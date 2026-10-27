# T10 evidence: loop fetching, scoring, variety, off-lead estimate, naming

All runs are from **London** only: the Clapham Common spike start
(`pipeline/spikes/starts.json`, 51.4638, -0.1502). The Worker ran with
`wrangler dev` on slot 2 (port 8789, inspector 9289) in front of the local
GraphHopper (London graph `graph-prod-london`, profile `foot_green_tuned`,
port 8996), with ORS as the fallback. Vite ran on 5175 with
`VITE_API_BASE=http://localhost:8789`.

| File | What it shows | Fixed after review |
| --- | --- | --- |
| `worker-loops-curl.txt` | Real `POST /loops` transcripts: a fresh 40-minute request (8 GraphHopper candidates, 1.1 s), the shuffle/top-up request with `excludeSeeds` 0–7 (seeds 8–15, 0.77 s), then requests 3–7 in the same minute: the 7th gets **429 `rate_limited` with `Retry-After: 60`**. Geometry is summarised (seed, distance, point count). | — |
| `dev-loops-busy-429-dark.jpg` | `/dev/loops` right after that 429: state `busy`, copy "Busy morning. Try again in a minute." | Found that `retryAfterSec` is missing in the browser (see "Open issues"). |
| `dev-loops-ready-40min-dark.jpg` | After "Try again": the first request (served from the Worker cache) gives 2 loops, so the hook makes **one** top-up with `excludeSeeds` 0–7 and shows 3 (`ready`). Clapham Common loop drawn on the map. | — |
| `dev-loops-60min-dark-375.png` | 60 minutes, uncached: one request (1.2 s), 3 loops ready in **1.67 s** (hook start to settled). Names "Clapham Common & Cock Pond loop (south-east)", "… (east)", "Clapham Common loop"; park id `osm:r1290065`; off-lead estimate with the "Estimate" label. Genuinely dark. | "Waterplay" became "Cock Pond": a bracketed name now wins when only it says what the place is (`cleanPlaceName`). |
| `dev-loops-20min-light-375.png` | 20 minutes, uncached: both requests made (fresh, then one top-up), nothing passes: state `none`, reason `below_quality_bar`, copy "No great loops from here yet…", in **2.93 s**. | Added the dev-only `__loopsDebug` drop list to find out why (below). |
| `dev-loops-40min-shuffle-light-375.png` | 40 minutes, then **Shuffle**: the shuffle sends `excludeSeeds` 0–15, its single top-up 0–23; 1 loop passes (`partial`, "Only one loop here is worth walking…"), never a loop already shown, in **2.06 s**. | — |
| `time-to-loops.jsonl` | One line per captured run: state, reason, copy, requests with their times, hook time, page-load time, and each loop's name, distance, green share, off-lead and parks. | — |

## Time to loops (desktop, M-series Mac, dev build)

| Run | Requests | Worker time | Hook start → settled |
| --- | --- | --- | --- |
| 60 min, uncached | 1 | 1,229 ms | 1,668 ms |
| 20 min, uncached (none) | 2 (top-up) | 1,262 + 1,159 ms | 2,928 ms |
| 40 min shuffle, uncached | 2 (top-up) | 931 + 1,007 ms | 2,058 ms |
| 40 min, Worker cache | 2 (top-up) | 13 + 8 ms | 82 ms |

So scoring, tiles, naming and the Dexie save cost about 0.4–0.6 s on a
desktop; the rest is routing. **The A15 run (< 10 s) is not done here**: it
needs a deployed Worker or the device rig (slot 6), and belongs with T11's
"p90 time to cards" check.

## Why 20 minutes found nothing (from `__loopsDebug`)

Of 16 GraphHopper candidates for 1,440 m, 12 were outside ±10% (mostly
+19% to +72%; one was 1,378 m but 834 m once its spurs were cut), and the 4
in the window were 0% green streets. The hook did the right thing (one top-up,
then `none` with the reason). The cause is the Worker's GraphHopper length
calibration for short loops, reported below.

## Tests

- Core: `variety.test.ts` (a loop walked in the last 7 days ranks below an
  equal fresh one; not after 7 days; favourites exempt; shown loops
  excluded), `offLead.test.ts` (size and road factors, big park vs road edge
  vs small square, pieces across tiles, confidence, plus real Clapham tile),
  `naming.test.ts` (parks by feature id, ponds, generic-word shortening,
  direction fallback, unique names, real tile), `areaContext.test.ts`,
  `polyline.test.ts`.
- Web: `useLoops.test.tsx` (mocked `fetch` for the Worker and the tiles, real
  Clapham tile): loading, ready, partial with exactly one top-up and every
  seed excluded, top-up that completes the set, none, none_in_window,
  offline, the Worker's exact 429 → busy with `Retry-After`, 503
  upstream_busy → busy, 502 → error and retry, a quiet top-up failure,
  shuffle exclusion (a shown route under a new seed is dropped), too_similar,
  abort on query change and on unmount, variety through Dexie.
- Gate: `pnpm lint && pnpm typecheck && pnpm test` → core 318, pipeline 87,
  web 309, worker 458 passed.
