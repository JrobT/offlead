# Worker W2: router layer, geocode, route-home, reports, events, D1 limits

Code: `apps/worker/src/` (`router/`, `loops.ts`, `geocode.ts`, `routehome.ts`, `reports.ts`, `events.ts`, `limits.ts`, `retention.ts`, `upstream.ts`, `geo.ts`, `hmac.ts`, `breaker.ts`, `cache.ts`, `ratelimit.ts`, `guards.ts`, `index.ts`), `apps/worker/migrations/`, `apps/worker/wrangler.toml`, and the parks exporter `pipeline/parks-export.ts` (+ `pipeline/lib/parks-sql.ts`).
Tests: `apps/worker/test/` (451 tests, run inside workerd with a real local D1 and Cache API) and `pipeline/lib/parks-sql.test.ts` (13).

Two review rounds are in here: the first build, then the Opus code review and security audit fixes (see "Review fixes" below).

## What it does

### Router layer (`src/router/`)

- **`LoopRouter`** (`types.ts`): `loop(start, target, seed, {signal, timeoutMs})` and `route(from, to, {signal, timeoutMs})`. Failures are `RouterError(router, upstreamStatus)` (0 = network, timeout or abort); an unusable answer is `null`. Nothing in an error or a log carries coordinates.
- **`GraphHopperRouter`** (`graphhopper.ts`): `POST {GRAPHHOPPER_URL}/route`.
  - **Loops:** `algorithm=round_trip`, `round_trip.distance`, `round_trip.seed`, `ch.disable`, `points_encoded=false`, `instructions=false`, profile **`foot_green`** (the approved profile; `GRAPHHOPPER_PROFILE` overrides), and `details=[road_class, road_environment]` only: `surface` is not in the graph's encoded values and GraphHopper answers 400 for a detail it does not have. **No custom model is sent**: the profile carries its own. `src/router/graphhopper-model.json` stays as an **optional override, off by default** (`GRAPHHOPPER_CUSTOM_MODEL=true` sends it with every loop request).
  - **Walking home:** plain two-point `/route` on the stock `foot` profile (`GRAPHHOPPER_ROUTE_PROFILE`).
  - **wayKinds** from `details.road_class`. GraphHopper writes the values in **lower case** (`"residential"`), so the mapping ignores case (and a `_link` suffix): `footway path track bridleway cycleway pedestrian steps` are `path`; `motorway trunk primary secondary tertiary residential unclassified service living_street road` are `road`; the rest (including `platform`, `corridor`, null) is `other`. The test fixture is a GraphHopper 11.1 `/route` response with lower-case values.
  - Own overshoot factor, `graphHopperOvershoot` = 1 (unmeasured), in the same structure as ORS's. `time` is milliseconds and is converted. Optional `GRAPHHOPPER_TOKEN` goes out as `Authorization: Bearer`.
- **`OrsRouter`** (`ors.ts`): the T03 request plus `extra_info: ["waytype"]` (codes 1-3 `road`, 4-8 `path`, the rest `other`). The **overshoot calibration** lives here: it asks for `target / (1.025 + 0.54 / km)` (3,000 m becomes 2,490 m; floor 200 m).
- **`createRouters(env)`**: `[GraphHopper (if GRAPHHOPPER_URL is https or localhost), ORS (if ORS_API_KEY)]`.

### `/loops`

- **One deadline of 8 s per request.** GraphHopper gets 3 s (while a fallback follows it); ORS gets what is left (at least 1 s); a lone router gets all of it.
- **GraphHopper first, ORS tops up.** Each router's answers are cached per seed under its own key (`loops/v3?r=<router>&lat&lng&d&seed`, 24 h). The first router is asked for every missing seed. **If fewer than 3 loops are in hand afterwards (or fewer than `count`, when that is smaller), the next router is asked for the seeds still missing, and the two sets are returned together.** So a request can mix GraphHopper and ORS loops (logged as `router: mixed`); the client scores them all the same. With 3 or more, ORS is not called.
- **ORS as the fallback makes at most 4 calls** (`ORS_FALLBACK_MAX_CALLS`), however large `count` is. ORS on its own (no GraphHopper configured) still fans out up to `count`.
- **GraphHopper breaker:** when **50% or more** of a fan-out failed with a **5xx, a network error or a timeout**, GraphHopper is skipped for 30 s. A **4xx never trips it** (for example "point out of the graph": that is the request's fault, not the service's). ORS keeps its 60 s breaker on 429 and 403.
- **Great Britain only:** `start` must lie inside the box lon -8.7..1.9, lat 49.8..60.95 (the UK with a little sea), else 400. Checked before any limiter or upstream. The core schema is unchanged.
- **Default `count` is 8.** The log line has `router` (`graphhopper`, `ors`, `mixed`, `cache`, `none`), `fallback`, `budgetExhausted`; never coordinates, hashes or keys.
- **Limits (D1, `src/limits.ts`):**
  - per-minute binding (6 a minute per IP and per install hash), unchanged;
  - **30 an hour per install hash**, 120 an hour per IP, checked **in parallel** (one round trip, not two);
  - **the ORS budget**: 1,800 calls per UTC day for everyone, and **100 calls per IP per day**. A request reserves its calls (all or nothing) from the IP's share first, then the global budget. The answer is 429 `rate_limited` when the address used its share, 503 `upstream_busy` when the global budget is spent. **The budget fails closed** (see below).

### Other routes

| Route                    | Behaviour                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /geocode?q=`        | UK postcodes only, on **postcodes.io**. Cached 30 days (unknown postcodes 1 day) under a **hash** of the postcode. Never logged or echoed. 20 a minute per IP.                                                                                                                                                                                                                  |
| `POST /route-home`       | `{from, to}` inside the UK and within 50 km. GraphHopper (3 s) then ORS (rest of 8 s). Per-minute binding, 60 an hour per IP, and the ORS budget and IP share for a fallback. Nothing cached or logged but router, statuses, latency.                                                                                                                                                |
| `POST /reports`          | `{parkId, answer, installHash}`; `parkId` must be a **pipeline id** (`ParkIdSchema` from core) **and exist in `parks`** (404 otherwise). One report per park per day per install **and** per IP (409). 20 a day per install hash and per IP. Returns 201 with the park's totals. Stores HMACs only (see below).                                                                 |
| `GET /park-scores?bbox=` | Totals for parks inside the box (at most 1 degree per axis, 500 parks), **joined to `parks`**; a score without a known position is never returned. `Cache-Control: public, max-age=300`. The plan uses `parks_position` (`SEARCH p USING INDEX parks_position (lat>? AND lat<?)`, then a primary-key lookup of the score).                                                          |
| `POST /events`           | Up to 50 events; names and dimensions per core (`isAllowedDim`), `value` at most 1e9. Written with **3 statements** however many groups (`INSERT ... SELECT ... FROM json_each(?)`). 200 a day per install hash, 1,000 per IP.                                                                                                                                                      |

Every POST goes through the Origin check (403), the Content-Type check (415) and a body limit (413), then Zod (400). GETs get the Origin check. A refused limit is 429 with `Retry-After`: 60 when the per-minute binding answered, the seconds to the end of the window when D1 did.

### D1 (`migrations/`, local only)

- `wrangler.toml` binds `DB` to database `offlead` with the **placeholder id `00000000-0000-0000-0000-000000000000`** (also in `[env.production]`). No Cloudflare login yet, so it exists only in `.wrangler/state`.
  - Create it: `pnpm --filter @offlead/worker db:migrate:local`.
  - Load parks: `wrangler d1 execute offlead --local --file pipeline/out/parks-gb-greater-london.sql` (see the exporter below).
  - At T27, after `wrangler login`: `wrangler d1 create offlead`, put the id in both places, `wrangler d1 migrations apply offlead --remote`, then load the parks with `--remote --file`.
- `0001_reports.sql`: `offlead_reports` and `park_scores`. These migrations were never applied anywhere but local development, so `0001` was edited in place for the privacy changes rather than patched by a new one.
  - Reports hold `install_hmac` and `ip_hmac` (HMAC-SHA-256 with `REPORTS_SECRET` over install hash or IP **plus the day**, so a day's rows cannot be joined to another's), `created_at` rounded to 00:00 UTC, `day`.
  - Unique on `(park_id, install_hmac, day)` and `(park_id, ip_hmac, day)`: one report per park per day per install and per IP (ballot stuffing with fresh install hashes from one address is a 409).
- `0002_events.sql`: `events_daily` and `events_seen`. **Distinct installs by linear counting**: each install hash falls into one of 4,096 buckets; `installs_buckets` is how many are occupied for the day, event and dimension; estimate `-4096 * ln(1 - occupied / 4096)` (about 1% error at 1,000 installs; the test checks 300 random installs within 5%). No install hash is stored. The SPEC column `installs_hll` is `installs_buckets` here.
- `0003_limits.sql`: `limit_counters (key, count, expires_at)`. Keys are `<scope>-<ip|install>:<window>:<HMAC(LIMITS_SECRET, scope + window + subject), 32 hex>` and `ors:<day>`; no address or install hash is stored. One atomic upsert with a `WHERE count + n <= limit`, so a refusal does not move the counter and concurrent requests cannot overshoot (a test sends 25 at once against a limit of 10).
- `0004_parks.sql`: `parks (park_id PK, lat, lng, name)` with an index on `(lat, lng)`.

### Fail-open and fail-closed

- **Per-subject counters** (hourly and daily limits for installs and IPs) **fail open** when D1 is missing or errors, or `LIMITS_SECRET` is missing: the app must keep working, and the per-minute binding is still in front.
- **The ORS budget and the per-IP ORS share fail closed** (`consume(..., failClosed = true)` in `reserveOrsCalls`): no database, a D1 error or no `LIMITS_SECRET` allows no ORS call, because they are what protects a metered key. A refusal because the counter could not be read is a 503, not a 429. Cached loops and GraphHopper answers are still served. Shown in `curl-ops.txt` (the counters table is dropped; a cached request is served, a request that needs ORS gets 503, and ORS receives nothing).
- `/reports` answers a generic 500 without `REPORTS_SECRET` rather than storing unkeyed hashes.

### Parks exporter (`pipeline/parks-export.ts`)

Turns the pipeline's `green.geojsonseq` (the green-spaces build's source GeoJSON, with `park_id`, `name`) into one `INSERT OR REPLACE INTO parks` per park. The position is a point inside the park (`@turf/point-on-feature`: the centroid when it lies inside, else the nearest interior point). Only valid pipeline ids are exported (`ParkIdSchema`).

```
pnpm --filter @offlead/pipeline parks:export -- --country gb --region greater-london
pnpm --filter @offlead/pipeline parks:export -- --input <green.geojsonseq> --bbox -0.16,51.445,-0.12,51.47 --out parks.sql
```

Run against the London slice of the existing GB build (`parks-export-london.txt`): 1,412,822 features read, **68,428 parks** for Greater London in seconds. The Worker's test fixture, `apps/worker/test/fixtures/parks-london.sql`, is the same exporter's output for a slice of about 3 km square around Clapham (258 parks, Clapham Common is `osm:r1290065`). A whole-GB export is large and D1's free plan allows 100,000 rows written a day: export by region or split the file, and load it over several days.

### Daily cron (`src/retention.ts`)

`[triggers] crons = ["23 3 * * *"]` (both environments) runs `scheduled`: it deletes reports older than **`REPORTS_RETENTION_DAYS` (default 90)** and prunes expired limit counters, and logs only the count. `park_scores` totals stay (aggregates). Shown in `curl-ops.txt` with `wrangler dev --test-scheduled`.

### Secrets and settings

| Name                           | What                                                                                                                | Where                                                          |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `REPORTS_SECRET`               | HMAC key for report install hashes and IPs. Required for `/reports`.                                                | `.dev.vars.example` has a local-only value; `wrangler secret put` in production |
| `LIMITS_SECRET`                | HMAC key for limit-counter subjects. Required for the per-subject limits and the ORS budget.                        | same                                                           |
| `ORS_API_KEY`, `GRAPHHOPPER_TOKEN` | as before                                                                                                       | secrets                                                        |
| `GRAPHHOPPER_URL`              | https, or localhost over http; anything else is refused (logged as `graphhopper_url_refused`, value not logged); credentials in the URL are refused | var                                                            |
| `ORS_URL`, `POSTCODES_URL`     | local fakes only: https or localhost, and **ignored when `ENVIRONMENT = "production"`** (set in `[env.production.vars]`) | var                                                            |
| `ORS_DAILY_BUDGET`, `ORS_DAILY_IP_SHARE`, `REPORTS_RETENTION_DAYS`, `GRAPHHOPPER_PROFILE`, `GRAPHHOPPER_ROUTE_PROFILE`, `GRAPHHOPPER_CUSTOM_MODEL` | tunables, defaults 1800, 100, 90, `foot_green`, `foot`, off | var |

### Note for T3b (the GraphHopper service)

**Set the log level of `com.graphhopper.resources` to WARN** (Dropwizard syntax: `logging: loggers: { com.graphhopper.resources: WARN }`), so route points, which are a walker's start and end, are not logged. The spike's `config.yml` has `request_log.appenders: []`, which covers the access log; the logger level is separate.

## Review fixes

| #   | Review finding                                                                  | Fix                                                                                                                                                                                                                                                                     | Proof                                                                                                                      |
| --- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| 1   | GraphHopper `road_class` is lower case                                          | Case-insensitive mapping; fixture is a 11.1-shaped response with lower-case values                                                                                                                                                                                      | `router.test.ts` (lower, upper, mixed case, `_link`), `loops.test.ts` "maps lower-case road_class"                          |
| 2   | `surface` would make GraphHopper answer 400                                     | Details are `road_class`, `road_environment` only; the fake service returns 400 for any other detail                                                                                                                                                                    | `loops.test.ts` request-shape test; `fake-upstreams-log.txt` (`details=road_class+road_environment`)                       |
| 3   | Profile and custom model                                                        | Default profile `foot_green`; no custom model unless `GRAPHHOPPER_CUSTOM_MODEL=true`                                                                                                                                                                                    | `loops.test.ts`, `router.test.ts` ("sends no custom model unless asked"); fake log `profile=foot_green ... custom_model=false` |
| 4   | Latency: 5 s then 7 s, and two sequential limit checks                          | One 8 s deadline: GraphHopper 3 s, ORS the rest; IP and install counters checked in parallel                                                                                                                                                                            | `loops.test.ts` (timeouts recorded from `AbortSignal.timeout`, a real 3 s timeout), `limits.test.ts` (both queries in flight before either answers) |
| 5   | Partial GraphHopper results; breaker                                            | ORS tops up below 3 loops (max 4 calls); breaker trips at 50% failures on 5xx, network or timeout only, never on 4xx. The earlier "no mixing" claim in this README was wrong for the new behaviour and is replaced above                                               | `loops.test.ts` "partial GraphHopper answers", "GraphHopper breaker"                                                       |
| 6   | ORS budget drain                                                                | GB bounding box (400); 100 ORS calls per IP per day (429); fallback capped at 4 calls                                                                                                                                                                                   | `loops.test.ts` "Great Britain only", "per-IP daily share"; `routehome.test.ts`; `curl-transcript.txt` (Paris and New York 400) |
| 7   | Budget failed open                                                              | `failClosed` on `consume`, true for `reserveOrsCalls`                                                                                                                                                                                                                   | `limits.test.ts`, `loops.test.ts` "fails closed"; `curl-ops.txt`                                                            |
| 8   | Reports accepted any park id; clients sent a park position                      | `parks` table (0004) from the pipeline; `/reports` 404 for unknown parks; `/park-scores` joins `parks` and uses its index; no `OR lat IS NULL`; one report per park per day per HMAC(IP) too; exporter and a London fixture. The `center` extension is gone (core dropped it) | `reports.test.ts`; `pipeline/lib/parks-sql.test.ts`; `curl-transcript.txt` (404, ballot-stuffing 409); `d1-after-calls.txt` (query plan)  |
| 9   | Report privacy                                                                  | HMAC install hash and IP (with the day), `created_at` rounded to the day, 90-day cron (configurable), local secrets in `.dev.vars.example`                                                                                                                              | `reports.test.ts`, `retention.test.ts`; `d1-after-calls.txt` (HMACs, no raw values); `curl-ops.txt` (cron run)             |
| 10  | IPs in `limit_counters`                                                         | HMAC(`LIMITS_SECRET`, scope + window + subject) instead of a plain hash                                                                                                                                                                                                 | `limits.test.ts`; `d1-after-calls.txt`                                                                                      |
| 11  | Plain-http and overridable upstream URLs                                        | `safeUpstreamUrl`: https, or http to localhost, no credentials; `ORS_URL` and `POSTCODES_URL` ignored in production                                                                                                                                                     | `upstream.test.ts`, `router.test.ts`, `geocode.test.ts`                                                                     |
| 12  | `/events` ran 3 statements per group, up to 150                                 | 3 statements, each `... FROM json_each(?)`. Cloudflare's docs say a `db.batch()` counts as one query toward the free plan's 50 per invocation, but the bound parameters and statement count were still unbounded in the batch; now constant                              | `events.test.ts` "few statements, however many groups" (50 groups, exactly 3 statements)                                    |
| 13  | Postcode in the geocode cache key                                               | Key is `geocode/v2?h=<sha256>`                                                                                                                                                                                                                                          | `geocode.test.ts`                                                                                                           |
| 14  | GraphHopper logs route points at INFO                                           | Note for T3b above                                                                                                                                                                                                                                                      |                                                                                                                             |

## Files

| File | What it shows | Fixed after reviewing |
| --- | --- | --- |
| `test-output.txt` | Verbose Vitest run in workerd: 451 passing, 10 files (`loops` 130, `reports` 62, `events` 59, `geocode` 49, `router` 46, `routehome` 37, `upstream` 34, `limits` 24, `retention` 7, `health` 3). The pipeline's `parks-sql.test.ts` (13) runs in the pipeline's own suite. | A first run failed on three of my own expectations: Dublin is inside the UK box (the box is rectangular, so the Irish sea coast is in: Madrid is the test now), a D1 error on the ORS counters gave 429 where 503 is right (an unreadable counter is not a used share), and `http://evil.com@localhost` was accepted (now URLs with credentials are refused). |
| `curl-transcript.txt` | `wrangler dev --port 8793 --local` with fake upstreams and 68,428 London parks loaded: every endpoint and error class, now including the **GB-box 400s** (loops, route-home), a **404 for an unknown park**, the **ballot-stuffing 409** (new install hash, same address), a free-form and an SQL park id (400), the report limits, `/park-scores` over the joined table, the fallback with ORS capped at 4, and the **ORS budget running out**. | The first re-run of the budget section used `count: 2`, which needs only the 2 calls that were left, so it correctly returned 200; the section now asks for 3 (503) and then spends the last 2 on `/route-home`. |
| `curl-hourly-limit.txt` | The 30 an hour per install hash (6 a minute, 61 s waits): 30 x 200, then 429 with `Retry-After` from D1. | Unchanged from the first round; re-run after the rewrite of the counters (HMAC keys, parallel checks). |
| `curl-ops.txt` | The budget **failing closed** (the counters table is dropped: a cached request is served, a request that needs ORS gets 503, and the fake ORS receives nothing) and the **daily cron** deleting 2 of 3 old reports (200 and 100 days) while the 1-day-old report and the totals stay. | The first run showed `cached: false` for a "cached" request (it needed seeds that were not cached, so it went for ORS and was refused); the script now asks for the single cached seed. |
| `curl-live.txt` | The live smoke from the first round: 3 live ORS calls and 1 postcodes.io lookup (ORS accepted `extra_info: ["waytype"]`). **Not repeated:** the ORS request did not change, and no GraphHopper exists to call. | |
| `d1-after-calls.txt` | The local D1 after the transcript: parks loaded, reports with HMAC columns and day-rounded times, a query proving no raw install hash or IP anywhere, one row per park/install/day and per park/IP/day, the totals, **the park-scores query plan (index search)**, event counters, the ORS budget and per-IP share rows. | |
| `d1-migrations-local.txt` | `wrangler d1 migrations apply offlead --local` on an empty state: 0001 to 0004. | |
| `parks-export-london.txt` | The exporter's run over the London slice of the GB build. | |
| `wrangler-dev-log.txt` | What the Worker logged during the transcript. `grep` for coordinates, postcodes, hashes, addresses, park ids and secrets finds nothing. | Raw file had NUL bytes (two runs sharing a log path); cleaned. |
| `fake-upstreams-log.txt` | Method and path of what the fake upstreams received, and (no coordinates) the profile, algorithm, details and whether a custom model came with each GraphHopper request. | |
| `fake-upstreams.mjs`, `run-curl.sh`, `run-hourly.sh`, `run-ops.sh`, `run-live.sh`, `d1-queries.sh` | How the above were produced. | |
| `lessons.md` | Lessons for the Orchestrator to merge. | |

## Contract changes

None outstanding from this task (the coordinator's merge covered `ParkIdSchema`, `isAllowedDim`, `ReportResponseSchema` and `EventsResponseSchema`). Still true: `LoopsRequestSchema.installHash` becomes required when T9 sends it; until then only the per-IP limits apply to a request without one.

## Deviations and open issues

- **`@cloudflare/vitest-plugin` 1.4.7 instead of `@cloudflare/vitest-pool-workers`** (renamed and deprecated; 1.4.7 depends on wrangler 4.152.0, the repo pin). It brings Miniflare 5 (beta) as a dev-only dependency.
- **IP limits looser than install limits** on `/loops` (120 an hour) and `/events` (1,000 a day): a mobile carrier shares one address between many phones. `/reports` is 20 for both, and one report per park per day per IP means a household or carrier-NAT neighbour in the same park shares that one report: a deliberate trade for ballot-stuffing protection.
- **The UK box is rectangular** (lon -8.7 to 1.9, lat 49.8 to 60.95), so it also covers the Irish Sea and eastern Ireland (Dublin passes) but not Calais or Paris. A polygon would be tighter and is not worth the CPU on the free plan; the point is to stop loops being planned on the other side of the world.
- **GraphHopper overshoot is unmeasured** (factor 1): sample the self-hosted service the way CPA-live sampled ORS.
- **The placeholder custom model has never run against a real GraphHopper**; it is off by default.
- **Subrequest budget (free plan, 50):** with the ORS fallback capped at 4 the worst case is lower than before: 8 + 8 GraphHopper (cache reads, calls), 4 + 4 ORS (reads, calls), up to 12 cache writes and 4 to 5 D1 statements: about 40. Adding a step to `/loops` needs it counted again. CPU (10 ms) is not measured.
- **Parks must be loaded** before `/reports` accepts anything, locally and in production (T27); an unloaded `parks` table means every report is a 404.
- **Park ids for new OS Greenspace releases** can change; the table is rebuilt with each pipeline run (`INSERT OR REPLACE`), and a park that disappears keeps its old row until someone prunes it.
- The Cache API on `*.workers.dev` is still unverified (carried over from T03). The ORS key is not yet checked against the new host in production.
