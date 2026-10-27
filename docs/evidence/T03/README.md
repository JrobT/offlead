# T03: Worker `POST /loops` proxy

Code: `apps/worker/src/{loops,ors,cache,breaker,guards,ratelimit}.ts`, route wired in `src/index.ts`, config in `wrangler.toml`.
Tests: `apps/worker/test/loops.test.ts`, fixtures in `apps/worker/test/fixtures/`.

## How it behaves

`POST /loops` runs these steps in order, and each one can stop the request:

1. **Origin check.** An `Origin` header that is present but not on `ALLOWED_ORIGINS` gets 403 `forbidden`. No `Origin` (curl, the native app) is allowed.
2. **Content type.** Anything but `application/json` gets 415 `invalid_request`.
3. **Body limit.** More than 2048 bytes gets 413 `invalid_request`.
4. **Validation.** `LoopsRequestSchema` failures get 400 `invalid_request`. The message names the field and constraint, never the value.
5. **Rate limit.** 6 per minute per IP, and per `installHash` when sent. Over the limit gets 429 `rate_limited` with `Retry-After: 60`.
6. **Missing key.** No `ORS_API_KEY` gets a generic 500 `internal`; the cause is only in the log.
7. **Per-seed cache.** Each candidate is cached separately (Cache API, 24 h) under snapped start cell (3 decimals), distance bucket and seed. Only uncached seeds are fetched. `cached: true` means every candidate came from cache.
8. **Circuit breaker.** After an upstream 429 or 403, `busyUntil = now + 60 s` (per isolate). Until then, requests that need ORS get 503 `upstream_busy`; if some candidates are cached they are returned (200, `cached: false`) instead. The first 429 also aborts sibling requests in flight.
9. **Fan-out.** `count` (default 6, max 8) parallel ORS `round_trip` requests, seeds 0..n skipping `excludeSeeds`, asked from the snapped start and the bucketed length. Successful candidates are cached even when others fail (written with `waitUntil`). Empty or failed candidates are dropped. If none survive: busy statuses give 503 `upstream_busy`, anything else 502 `upstream_error`.

An unexpected exception goes to `app.onError`: it logs only `err.name` and returns a generic 500 `internal`.

Logs are one JSON line: `bucket`, `count`, `candidates`, `cached`, `cacheBypass` (`excludeSeeds` used), `upstreamStatuses`, `status`, `latencyMs`. Never coordinates or the key.

**Distance buckets.** The step is 5% of the target with a 50 m floor, fixed per octave (50 m up to 2 km, 100 m for 2-4 km, 200 m for 4-8 km, ...). A step that is exactly 5% of each individual target would never merge two targets. The bucket is at most 2.5% from the target (5% at 500 m); 720 m becomes 700 m and 1,080 m becomes 1,100 m.

## Review fixes (Opus code review and security audit)

| # | Fix | Where | Proof |
| --- | --- | --- | --- |
| 1 | Cross-site quota drain: 415 for non-JSON content types, 403 for a present but non-allowlisted `Origin` (including `null`); no `Origin` still allowed | `guards.ts`, `index.ts` | tests "rejects Content-Type", "403 forbidden", "no Origin"; curl cases 1a, 1b, 2 |
| 2 | Per-seed caching: shuffles are cacheable, a retry fetches only the failed seeds | `cache.ts`, `loops.ts` | tests "reuses cached seeds", "repeated shuffle is served from cache", "caches successful seeds when a sibling fails" |
| 3 | Circuit breaker (429 and 403, 60 s) and `AbortController` for siblings | `breaker.ts`, `loops.ts` | tests "opens the breaker", "treats 403 like 429", "cancels in-flight sibling requests", "serves cached candidates" |
| 4 | Rate limit: Workers Rate Limiting binding, 6 per 60 s, by IP and by `installHash` | `ratelimit.ts`, `wrangler.toml` | tests under "rate limit"; curl cases 8 and 9 (429 from the 7th valid request) |
| 5 | Production CORS list in `[env.production]`, `.filter(Boolean)` on parsed origins | `wrangler.toml`, `guards.ts` | `wrangler deploy --dry-run --env production` lists the binding and var; test "ignores empty entries" |
| 6 | Body limit 2048 bytes | `index.ts` | tests "oversized body"; curl case 4 |
| 7 | Generic 500 `internal` for the missing key and in `app.onError` (logs `err.name` only) | `loops.ts`, `index.ts` | tests under "error handling"; curl cases 6 and 7 |
| 8 | `instructions: false`, `elevation: false`, 7 s timeout, cache writes with `waitUntil` (awaited when there is no execution context) | `ors.ts`, `guards.ts` | test "sends the ORS round_trip request, lean" |
| 9 | Log line gains `upstreamStatuses` and `cacheBypass` | `loops.ts` | test "logs only bucket, counts, ..." |
| 10 | Proportional distance buckets | `cache.ts` | tests under "distance buckets" (720 and 1,080 m stay inside +/-10%; the whole 500-20,000 m range stays within 5%) |

## Files

| File | What it shows | Fixed after review |
| --- | --- | --- |
| `test-output.txt` | Verbose Vitest run: 62 tests passing (60 for `/loops`, 2 health). | A first draft of the bucket function was exactly 5% of each target, so it merged nothing; replaced by the per-octave step. A breaker test forgot to clear the call log between phases. |
| `curl-transcript.txt` | `curl` against `wrangler dev` on :8790 with no key: 415 (text/plain), 403 (foreign Origin), 400, 413, CORS preflight, generic 500 for the missing key (with and without Origin), and the 429 `rate_limited` response from the local rate limiter on the 7th valid request in a minute. | The first capture showed a 403 where I wanted the 415 (the Origin check runs first); case 1 is now split into 1a (allowed Origin, 415) and 1b (foreign Origin, 403). The 413 body is sent from a file so the transcript stays readable. |
| `wrangler-dev-log.txt` | What the running Worker logged: the request line and `missing_ors_key`, and wrangler's status lines. No coordinates reach the logs (`grep 51.46` finds nothing). | Nothing. |

## Rate limiting: what it does and does not cover

- The Workers Rate Limiting binding allows only 10 s or 60 s periods, counts per Cloudflare location, and is eventually consistent. Cloudflare's page does not say whether it is on the free plan; it ran in `wrangler dev` and passed `deploy --dry-run`. Confirm on first deploy (T27). If it is not available, the Worker still runs: with no binding the limiter allows every request.
- It stops loops and bursts. It does not enforce the SPEC F14 limit of 30 per hour per install, or a global daily budget for the ORS key (2,000 directions per day). Both need persisted counters (D1) and move to the W2 Worker batch.
- The circuit breaker is per isolate, so it is a best-effort guard, not a global one.

## ORS host

`api.openrouteservice.org` is deprecated: HeiGIT cut its quota, and its forum lists a switch-off in November 2026 (dates in the announcements disagree). The Worker calls `https://api.heigit.org/openrouteservice/v2/directions/foot-walking/geojson`, which answered with 401 "Authorization field missing" like the old host. HeiGIT says existing keys work on the new host. The founder's key should be checked against the new dashboard.

Status codes for quota: community reports say 429 is the per-minute limit and 403 the daily quota; the ORS docs do not say. The breaker treats both as "busy". A bad key also gets 403, so a misconfigured key looks like `upstream_busy` for a minute; the log line shows `upstreamStatuses: [403, ...]`.

## Not done here (needs the founder's key, run by the Orchestrator)

- A real `curl` against `wrangler dev` returning >= 5 London loops, then a second identical call returning `cached: true`. Unit tests cover both against fixtures only.
- `options.round_trip` (underscore) could not be checked against the live API; the docs page headings it `round-trip` (see `lessons.md`).
- The fixtures in `test/fixtures/ors-loop-seed-0..13.json` are hand-built from the documented GeoJSON shape, not recorded. Save a real response over one after the first call.

## Follow-ups for the Orchestrator (no code now)

- Move the tests to `@cloudflare/vitest-pool-workers`, so the Cache API, the rate limiting binding and `waitUntil` run in the real runtime instead of stubs.
- Check whether the Cache API is a no-op on `*.workers.dev` (not verified here). If it is, a custom-domain route is needed by T27, or per-seed caching and the breaker do the work alone.
- Consider dropping the `cached` flag from the response: it tells a caller whether someone nearby asked for this loop recently.
- Subrequest budget: a full cold request is up to 8 cache reads, 8 ORS calls and 8 cache writes (24 of the 50 allowed on the free plan).
- Add a "misconfigured" signal the client can act on if needed; today the missing key is indistinguishable from any other 500 by design.
