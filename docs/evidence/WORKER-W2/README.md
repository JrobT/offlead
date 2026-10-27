# Worker W2: router layer, geocode, route-home, reports, events, D1 limits

Code: `apps/worker/src/` (`router/`, `loops.ts`, `geocode.ts`, `routehome.ts`, `reports.ts`, `events.ts`, `limits.ts`, `breaker.ts`, `cache.ts`, `ratelimit.ts`, `guards.ts`, `index.ts`), `apps/worker/migrations/`, `apps/worker/wrangler.toml`.
Tests: `apps/worker/test/` (335 tests, run inside workerd with a real local D1 and Cache API).

## What changed

### Router layer (`src/router/`)

- **`LoopRouter`** (`types.ts`): `loop(start, target, seed, signal)` and `route(from, to, signal)`. Failures are `RouterError(router, upstreamStatus)` (0 = network, timeout or abort); an unusable answer is `null`. Nothing in an error or a log carries coordinates.
- **`GraphHopperRouter`** (`graphhopper.ts`): `POST {GRAPHHOPPER_URL}/route` with `algorithm=round_trip`, `round_trip.distance`, `round_trip.seed`, `ch.disable` (custom models need flexible mode), the custom model from **`graphhopper-model.json`** (the one file the Orchestrator replaces), `details=[road_class, road_environment, surface]`, `points_encoded=false`, `instructions=false`. 5 s timeout. Optional `GRAPHHOPPER_TOKEN` is sent as `Authorization: Bearer`, optional `GRAPHHOPPER_PROFILE` (default `foot`). `time` is milliseconds and is converted.
  - **wayKinds** from `details.road_class`: `FOOTWAY PATH TRACK BRIDLEWAY CYCLEWAY PEDESTRIAN STEPS` are `path`; `MOTORWAY TRUNK PRIMARY SECONDARY TERTIARY RESIDENTIAL UNCLASSIFIED SERVICE LIVING_STREET ROAD` are `road`; everything else (including `PLATFORM`, `CORRIDOR`, null) is `other`. `road_environment` and `surface` are requested as the brief says but not used yet.
  - The placeholder model only multiplies priority by values between 0 and 1 (GraphHopper does not like more than 1): motorway 0, trunk 0.05, primary 0.1, secondary 0.2, tertiary 0.4, residential and service 0.6. Footway, path and track are untouched, so they are "preferred" by comparison. A test pins this shape (penalised roads, unpenalised paths, multipliers within 0 to 1) so a tuned model that breaks it is noticed.
  - Own overshoot factor: `graphHopperOvershoot` is 1 (unmeasured), in the same structure as ORS's.
- **`OrsRouter`** (`ors.ts`, the old `src/ors.ts` moved): the same request as before plus `extra_info: ["waytype"]`; codes 1-3 are `road`, 4-8 are `path`, the rest `other`. **Overshoot calibration lives here**: it asks for `target / (1.025 + 0.54 / km)` (3,000 m becomes 2,490 m; floor 200 m), so the bucketed target is what the user gets back, not what ORS is asked for.
- **`createRouters(env)`** returns `[GraphHopper (if GRAPHHOPPER_URL), ORS (if ORS_API_KEY)]`. `ORS_URL` and `POSTCODES_URL` override the upstream hosts for local fakes only.

### `/loops`

- Tries GraphHopper first; on **error, timeout (5 s) or an empty result** it goes to ORS for the seeds still missing. If GraphHopper returned any loop, nothing is topped up from ORS (no mixing).
- **Cache is keyed by router** (`loops/v3?r=<router>&lat&lng&d&seed`, 24 h, per seed). While GraphHopper is down, ORS-cached loops from an earlier fallback are still served without upstream calls.
- A GraphHopper that **failed completely** is skipped for 30 s (per-isolate breaker), so each request does not wait the 5 s first. ORS keeps its 60 s breaker (429 and 403).
- **Default `count` is 8.**
- The log line gains `router` (`graphhopper`, `ors`, `cache`, `none`), `fallback` and `budgetExhausted`. Still no coordinates, no hash, no key.
- **Limits** (all in `src/limits.ts`): the per-minute binding is unchanged (6 a minute per IP and per install hash). New, in D1: **30 `/loops` an hour per install hash** (and 120 an hour per IP, looser because a carrier shares one address), and a **global ORS budget of 1,800 calls per UTC day** (`ORS_DAILY_BUDGET` overrides). The budget is reserved before an ORS fan-out, all or nothing; when it is spent the answer is 503 `upstream_busy` (cached loops are served if there are any). GraphHopper calls are not metered.

### New routes

| Route                  | Behaviour                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /geocode?q=`      | UK postcode only (format-checked, normalised to `SW4 0AA`), looked up on **postcodes.io** (no key). Cached 30 days (unknown postcodes 1 day). 400 for a non-postcode, 404 `not_found` for an unknown or terminated one, 502 and 503 for upstream trouble. The postcode is never logged or echoed. Rate limited (20 a minute per IP).                                              |
| `POST /route-home`     | `{from, to}` to `{distanceMeters, durationSeconds, coordinates}` via GraphHopper then ORS (plain directions, no custom model). `from` and `to` must be within 50 km. Per-minute binding plus 60 an hour per IP; an ORS fallback uses the daily budget. Nothing cached, nothing logged but router, statuses and latency.                                                              |
| `POST /reports`        | One report per park per install per UTC day (unique index; 409 `conflict`), 20 a day per install hash and per IP, per-minute binding. The report and the park totals change in one D1 batch. Returns 201 with the park's totals. The Worker returns counts only; the client decides from 3 reports (F6).                                                                          |
| `GET /park-scores?bbox=` | The totals for parks in the box (at most 1 degree per axis, 500 parks, most reported first), `Cache-Control: public, max-age=300`. See "Contract changes".                                                                                                                                                                                                                         |
| `POST /events`         | Up to 50 events, names from the contract, dimensions only as short bucket labels (no `.`, `,` or spaces, no run of 5 digits, so a coordinate cannot pass). Written to `events_daily`; 202 `{accepted}`. 200 a day per install hash (1,000 per IP), per-minute binding.                                                                                                              |

Every POST goes through the Origin check (403), the Content-Type check (415) and a body limit (413: 1 KB for `/route-home` and `/reports`, 16 KB for `/events`, 2 KB for `/loops`), then Zod (400). GETs get the Origin check. CORS is unchanged. A refused limit is 429 `rate_limited` with `Retry-After`: 60 when the per-minute binding answered, the seconds to the end of the window when D1 did.

### D1 (`migrations/`, local only)

- `wrangler.toml` binds `DB` to database `offlead` with the **placeholder id `00000000-0000-0000-0000-000000000000`** (also in `[env.production]`). There is no Cloudflare login, so it exists only in `.wrangler/state`.
  - Create it locally: `pnpm --filter @offlead/worker db:migrate:local` (`wrangler d1 migrations apply offlead --local`).
  - At T27, after `wrangler login`: `wrangler d1 create offlead`, put the id in both places, then `wrangler d1 migrations apply offlead --remote`.
- `0001_reports.sql`: `offlead_reports` (+ `day`, and a unique index on `(park_id, install_hash, day)`) and `park_scores` (+ nullable `lat`, `lng`).
- `0002_events.sql`: `events_daily (day, event, dim, count, value_sum, installs_buckets)` and `events_seen`. **Distinct installs by linear counting**: each install hash falls into one of 4,096 buckets (its first 12 bits); `installs_buckets` is how many are occupied for that day, event and dimension; the estimate is `-4096 * ln(1 - occupied / 4096)`. No HyperLogLog (no binary sketch to read-modify-write), no install hash stored, about 1% error at 1,000 installs (a test checks 300 random installs land within 5%). Honest limit: past about 5,000 daily installs per event, use a bigger bitmap. The SPEC column `installs_hll` is `installs_buckets` here.
- `0003_limits.sql`: `limit_counters (key, count, expires_at)`. Keys are `<scope>-<ip|install>:<window>:<salted hash>` and `ors:<day>`; no raw IP or install hash is stored (the salt includes the window, so the hash changes each hour or day). Updates are one atomic `INSERT ... ON CONFLICT DO UPDATE ... WHERE count + n <= limit RETURNING`, so a refusal does not move the counter and concurrent requests cannot overshoot (a test sends 25 at once against a limit of 10). Rows are pruned about once in 50 requests. **Fails open**: a D1 error or a missing binding lets the request through and logs only the error name; the upstream quotas, the per-minute binding and the ORS breaker still stand in front of the expensive calls.

### Tests (`@cloudflare/vitest-plugin`)

- The brief's `@cloudflare/vitest-pool-workers` 0.23.0 is deprecated and renamed `@cloudflare/vitest-plugin`. **1.4.7** (published 2026-10-22, older than 3 days) depends on wrangler 4.152.0, the repo's pin, and needs Vitest `^4.1`. Pinned exactly in `apps/worker/package.json`. No release-age exclusion was added; `pnpm-workspace.yaml` is untouched.
- Tests run in workerd with `wrangler.toml` as the config: real D1 (migrations applied by `test/apply-migrations.ts`), real Cache API (a fresh named cache per test, stubbed as `caches.default`), real Rate Limiting bindings, real `ExecutionContext`/`waitUntil`. Only upstream `fetch` is stubbed, from fixtures.
- 335 tests: `loops` 96, `events` 57, `reports` 50, `geocode` 47, `router` 34, `routehome` 31, `limits` 17, `health` 3. They cover validation, per-minute and D1 limits (including the real local binding giving the 7th `/loops` a 429), 409 duplicates, the GraphHopper to ORS fallback (error, network failure, empty result, a real 5 s timeout, breaker, cache keyed by router), wayKinds for both routers, budget exhaustion and day rollover, no coordinates, postcodes, hashes or keys in any log line (a console spy on every path), CORS and the Content-Type, Origin and body-size guards on every new route, and the fail-open behaviour.

## Files

| File | What it shows | Fixed after reviewing |
| --- | --- | --- |
| `test-output.txt` | Verbose Vitest run in workerd: 335 passing, 8 files. | A first run failed on two of my own expectations (a hand-computed ORS length of 990 m that is really 992 m, and two postcodes with doubled spaces that the first regex refused). The second was a real gap: `normalisePostcode` now collapses inner whitespace. |
| `curl-transcript.txt` | `curl` against `wrangler dev --port 8793 --local` with fake upstreams: every endpoint, every error class (400, 403, 404, 409, 413, 415, 429, 503), the per-minute limiter (7th request 429), the 20-a-day report limit, the 200-events limit, the GraphHopper to ORS fallback for `/loops` and `/route-home`, and the ORS budget running out. | The first capture showed `bbox: body: ...` in error messages and a tuple error for a bbox with three numbers; fixed (`bbox min must be less than max`, `bbox must be minLng,minLat,maxLng,maxLat.`). It also "proved" the 20-a-day limit with the per-minute binding's 429 (`Retry-After: 60`); the transcript now waits a minute and shows the D1 answer (`Retry-After` about 24,000 s). |
| `curl-hourly-limit.txt` | The 30 an hour per install hash, slowly (6 a minute, 61 s waits): 30 x 200, then 429 with a long `Retry-After` from D1. | New after the lesson above. |
| `curl-live.txt` | The live smoke: **3 live ORS calls** (`/loops` count 2, then the same request from cache, then `/route-home`) and 1 live postcodes.io lookup, through `wrangler dev` with the real key read by wrangler from `.dev.vars` (via a symlink, since removed; the key was never printed or copied). ORS accepted `extra_info: ["waytype"]` and the response mapped to `wayKinds` (ranges of `path` and `road`). For a 3,000 m target the calibrated request (2,490 m) came back 3,116 m and 3,333 m (+4% and +11%). | The `extra_info` request shape was unverified before this; now confirmed live. |
| `d1-after-calls.txt` | The local D1 after the transcript: reports, park totals, event counters with occupied buckets, the ORS budget row, hashed limit keys, and a query proving no raw IP or install hash is in `limit_counters`. | Nothing. |
| `d1-migrations-local.txt` | `wrangler d1 migrations apply offlead --local` on an empty state. | Nothing. |
| `wrangler-dev-log.txt` | What the Worker logged during the transcript: one JSON line per request, and wrangler's request lines. `grep` for the London digits, the postcodes and the install hashes finds nothing. | The raw file had NUL bytes (two wrangler runs sharing one log path); cleaned before saving. |
| `fake-upstreams-log.txt` | Method and path of every request the fake upstreams received, across the three runs of the transcript (the first two were debugging runs): one postcodes lookup per postcode per run, so the 30-day cache is working, and ORS only when GraphHopper was down or absent. | Nothing. |
| `fake-upstreams.mjs`, `run-curl.sh`, `run-hourly.sh`, `run-live.sh`, `d1-queries.sh` | How the above were produced. | `run-curl.sh` first quoted arguments with backslashes; now with single quotes. |
| `lessons.md` | Lessons for the Orchestrator to merge. | |

## Contract changes requested (`packages/core/src/api.ts`)

1. **`ReportRequestSchema`: add `center: LatLngSchema.optional()`** (the park's centroid, public data, not the walker's position). `park_scores` has no position, so `GET /park-scores?bbox=` cannot filter without it. The Worker already accepts it (a local extension of the schema in `reports.ts`), rounds it to about 100 m and keeps the first one it sees. Until clients send it, `/park-scores` also returns parks with no known position (capped at 500), so no park is hidden.
2. **Response schemas for the new routes**, so the client types them: `POST /reports` returns 201 `{parkId, yes, no, unsure}` (a `ParkScoreSchema`), `POST /events` returns 202 `{accepted: number}`.
3. **`EventSchema.dim`**: tighten to the Worker's rule, `/^[A-Za-z0-9_+<>-]{1,32}$/` with no run of 5 or more digits, so a client mistake fails in its own tests, not in production.
4. **`LoopsRequestSchema.installHash`** becomes required when T9 sends it (the hourly limit only applies per install when it is present; without it only the per-IP limits apply).

## Deviations from the brief

- **`@cloudflare/vitest-plugin` 1.4.7 instead of `@cloudflare/vitest-pool-workers`** (renamed and deprecated; see above).
- **The IP limit on `/loops` (120 an hour) and `/events` (1,000 a day)** is looser than the per-install limit. SPEC F14 says "per install hash + IP" with one number; one number per IP would block a mobile carrier's shared address. `/reports` uses 20 for both, as the brief says.
- **`/route-home` has its own 60 an hour per IP** (it can spend the ORS key); the brief only asked for "rate-limited".
- **`API_LIMITER`**, a second per-minute binding (20 a minute per IP), for every route but `/loops`.
- **`ORS_URL`, `POSTCODES_URL`, `GRAPHHOPPER_PROFILE`, `GRAPHHOPPER_TOKEN`, `ORS_DAILY_BUDGET`** env vars, so evidence runs against fakes and T3b can add the shared secret without another code change.

## Open issues and notes for the Orchestrator

- **GraphHopper overshoot is unmeasured** (factor 1). Sample the self-hosted service the way CPA-live sampled ORS, then fit `graphHopperOvershoot`.
- **The custom model is a placeholder** (`src/router/graphhopper-model.json`). It has never run against a real GraphHopper; its syntax follows the custom-model docs but is untested live. T3b should run it once.
- **Subrequest budget on the free plan (50):** the worst case, a cold request where GraphHopper fails and ORS fills 8 seeds, is about 44 (cache reads, upstream calls, cache writes and 3 to 4 D1 statements). Adding a step to `/loops` needs this counted again.
- **Worker CPU (10 ms on the free plan):** eight GraphHopper responses with `details` arrays are parsed per cold request. Not measured; check the first deploy's CPU time.
- **Fail-open limits:** if D1 is down the hourly limits and the ORS budget stop counting. The ORS breaker and the per-minute binding remain. A stricter choice for the budget (fail closed) is one line in `limits.ts`.
- **`install_hash` is stored with each report** (weekly salted, never joined to anything). Consider deleting `install_hash` from reports older than 7 days when the privacy policy is written.
- **`@cloudflare/vitest-plugin` brings Miniflare 5 (beta)** as a dev-only dependency; the Worker bundle is unaffected (`wrangler deploy --dry-run` shows 895 KiB, 151 KiB gzip).
- The Cache API on `*.workers.dev` is still unverified (carried over from T03).
- Pending from earlier tasks and still true: the ORS key is not checked against the new host in production.
