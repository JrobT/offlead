# T03: Worker `POST /loops` proxy

Code: `apps/worker/src/{loops,ors,cache}.ts`, route wired in `src/index.ts`.
Tests: `apps/worker/test/loops.test.ts`, fixtures in `apps/worker/test/fixtures/`.

## How it behaves

- Body validated with `LoopsRequestSchema`; any failure returns 400 `invalid_request` (the message names the
  field and constraint, never the value).
- Key check happens after validation: no `ORS_API_KEY` returns 500 with a clear message.
- Cache: Workers Cache API (`caches.default`), key = start rounded to 3 decimals, target in 200 m buckets, count;
  24 h TTL (`Cache-Control: max-age=86400`). A hit returns `cached: true` with no upstream calls.
- Miss: `count` (default 6) parallel ORS requests, seeds 0..n skipping `excludeSeeds`. ORS is asked for the
  _snapped_ start and the _bucketed_ length, so a cached answer is valid for every request that maps to the same key.
- Failed or empty candidates are dropped. If none survive: any upstream 429 gives 503 `upstream_busy`, else 502
  `upstream_error`.
- Logs: one JSON line with `bucket`, `count`, `candidates`, `cached`, `status`, `latencyMs`. No coordinates, no key.

## Files

| File | What it shows | Fixed after review |
| --- | --- | --- |
| `test-output.txt` | Verbose Vitest run, 27 tests passing (25 new for `/loops`, 2 existing health). Covers valid request, repeat served from cache with no upstream calls, cache key buckets, 24 h TTL, `excludeSeeds`, validation 400s, 429 to 503, other failures to 502, missing key 500, key never in responses or logs, no coordinates in logs, CORS preflight. | Cache-bucket test used a longitude that rounds to a different cell (-0.1384 vs -0.1388); the test was wrong, not the code. |
| `curl-transcript.txt` | `curl` against `wrangler dev` on :8790 with no key: 500 "missing key" on a valid body, 400s (bad range, not JSON, `count` 9), CORS preflight 204 with the allowed origin reflected. | Nothing; first capture was clean. |
| `wrangler-dev-log.txt` | What the running Worker logged for those requests: one structured line (bucket, count, candidates, cached, status, latencyMs) and wrangler's own status lines. Confirms no coordinates reach the logs. | Checked with `grep 51.46` (0 matches). |

## Not done here (needs the founder's key, run by the Orchestrator)

- A real `curl` against `wrangler dev` returning >= 5 London loops, and a second identical call returning
  `cached: true`. The unit tests cover both paths against recorded-style fixtures only.
- The ORS request body key `options.round_trip` could not be checked against the live API (no key; ORS answers
  "Authorization field missing" before validating the body). See `lessons.md`.

## Fixtures

`test/fixtures/ors-loop-seed-0..9.json` are hand-built, not recorded from the live API: no key was available. They follow the documented
`/geojson` shape (FeatureCollection with `metadata`, `bbox`, a Feature with `properties.segments`,
`properties.way_points`, `properties.summary.{distance,duration}` and a LineString). The first real call should be saved
over them (replace one fixture and rerun the tests) to confirm the shape.
