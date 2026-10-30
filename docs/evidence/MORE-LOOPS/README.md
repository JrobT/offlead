# MORE-LOOPS · More GraphHopper candidates per load

**Question.** STRICT-LIVE found that most thin results come from the
+/-10% window and the green bar, not from the strict bar. Pools were 8 to 24
loops. GraphHopper on Oracle now answers a round trip in 10 to 30 ms. Can the
Worker ask for many more loops per load, within the Workers Free plan and
at no cost, so that at least 3 loops show in 80% or more of requests and none
in 5% or fewer?

**Answer: partly. 3 loops now show in 54% of requests (was 32%), and none in
22% (was 32%).** No request lost a loop, and the shown loops are as green as
before (median 29% green, 25% road). The 80% / 5% goal is **not** reached,
and more draws cannot reach it: 14 of the 20 requests that still show
nothing had **no loop at all that clears the green bar** in 49 to 90
candidates. Those are city centres (Leeds, Manchester, Liverpool, Nottingham,
Birmingham, Norwich, Belfast, Swansea Marina, Totnes). They need a better
route source or a different bar, not more seeds.

What changed (Worker, contract, app):

1. **30 GraphHopper loops a call** (was 12 up to 45 minutes and 8 above),
   at every length, when the app leaves `count` out (it always does). An
   explicit `count` (at most 8) behaves as before. ORS is unchanged: 8 when
   it is the only router, at most 4 as the fallback.
2. **GraphHopper loops are cached in blocks of 30 seeds**: one Cache API
   entry per router, grid square, distance bucket and block, instead of one
   per seed. Cache calls share the 50 subrequests with `fetch`, so the
   per-seed cache allowed about 15 loops. A cold call is now 36 subrequests,
   down from 40.
3. **No ferries.** Every GraphHopper request carries
   `road_environment == FERRY -> 0`. Loops outside 0.85x to 2x the target
   are dropped in the Worker; no trimming could bring them into the window
   (see "The ferry loops" below).
4. **Seeds without a usable loop go back as `emptySeeds`** (new, optional,
   in the response). The app excludes them with the seeds it received, so a
   top-up never asks for them again. **`seedsFrom`** (new, optional, in the
   request) lets the app skip all old seeds once it has more than 256.
5. **The GraphHopper daily budget is 450,000** (was 30,000), sized so that
   the loops cap stops loads first. ORS keeps 1,800. The GraphHopper
   fail-open rate is 600 a minute per isolate (was 240).

## Method

- **Same requests as STRICT-LIVE**: 30 public places x 20, 40 and 60 minutes
  at 72 m a minute. Each sends the app's grid square and bucket (1,450,
  2,900 and 4,400 m) and is scored against the walker's own target (1,440,
  2,880 and 4,320 m). `pipeline/spikes/strict-live.ts` replays each request
  as `useLoops` would: the first call, then top-ups while fewer than 3 loops
  pass, scored by the app's own `rankLoops` on OpenFreeMap tiles. The table
  below uses the shipped bar (50% road).
- **Against a local `wrangler dev`** (port 8789) pointed at the production
  GraphHopper (`GRAPHHOPPER_URL` and token in the ignored `.dev.vars`). There
  is no ORS key locally, so GraphHopper only, as in production. Requests were
  sequential, at least 1 s apart. Before: `main` at 1ec1376, 211 Worker
  calls. After: this branch, 189 Worker calls (each up to 30 GraphHopper
  round trips, fanned out by the Worker as in production).
- **Before reproduces STRICT-LIVE exactly**: 135 loops shown, 29 / 16 / 16 /
  29 for 3 / 2 / 1 / 0, the same as the production run.
- **After was measured with 2 top-ups at every length**. It was then replayed
  offline with the app's own top-ups (2 up to 45 minutes, 1 above), the
  policy that ships unchanged. Both are shown.
- **The spike leaves out of the ranking any loop over 3x the target** (52
  loops before, 0 after; see "The ferry loops"). They can never be in the
  window, so the counts shown do not change.

## Loops shown per request (shipped bar, as the app loads)

| Run | 3 loops | 2 | 1 | 0 | **Share with 3** | **Share with 0** | Loops shown | Mean |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Before (main) | 29 | 16 | 16 | 29 | **32%** | **32%** | 135 | 1.50 |
| **After, app's top-ups (ships)** | **49** | 5 | 16 | **20** | **54%** | **22%** | **173** | **1.92** |
| After, 2 top-ups at every length | 50 | 6 | 14 | 20 | 56% | 22% | 176 | 1.96 |

First call only (no top-ups):

| Run | 3 loops | 2 | 1 | 0 | Share with 3 | Share with 0 | Mean |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Before | 11 | 14 | 23 | 42 | 12% | 47% | 0.93 |
| After | 35 | 11 | 19 | 25 | 39% | 28% | 1.62 |

By target (share with 3 / share with 0 / mean):

| Run | 20 min | 40 min | 60 min |
| --- | --- | --- | --- |
| Before | 30% / 43% / 1.23 | 43% / 20% / 1.87 | 23% / 33% / 1.40 |
| After (app) | 40% / 37% / 1.50 | 63% / 17% / 2.17 | 60% / 13% / 2.10 |

By kind of place (mean loops / requests with none):

| Run | City centre (57) | Suburb (6) | Park (3) | Seaside (6) | Market town (9) | Village (9) |
| --- | --- | --- | --- | --- | --- | --- |
| Before | 1.61 / 16 | 2.00 / 0 | 3.00 / 0 | 0.67 / 3 | 0.11 / 8 | 1.89 / 2 |
| After (app) | 1.98 / 11 | 2.67 / 0 | 3.00 / 0 | 1.17 / 2 | 0.78 / 5 | 2.33 / 2 |

Shown loops, quality (the median green and road share asked for):

| Run | Loops | Median green | Median road | Median park path |
| --- | --- | --- | --- | --- |
| Before | 135 | 0.29 | 0.25 | 0.25 |
| After (app) | 173 | 0.29 | 0.25 | 0.25 |

**No request shows fewer loops than before** (`summary-before.csv`,
`summary-after.csv`). rankLoops' own picks match the shipped bar in all 90
requests, before and after.

## Why it stops at 54%

Funnel, every candidate in each request's final pool, shipped bar:

| Run | Candidates | Out of window | In window | Below the green / out-and-back bar | Strict bar (roads + shape) | Duplicate or outranked | Shown |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Before | 2,244 | 1,586 (71%) | 658 | 410 | 52 | 61 | 135 |
| After (app) | 4,457 | 2,913 (65%) | 1,544 | 1,016 | 133 | 222 | 173 |

- Twice the candidates gave 2.3 times the in-window loops (the Worker now
  drops loops that cannot fit) and 2.1 times the loops past the green bar
  (528 against 248). But they land in the requests that already had some:
  "duplicate or outranked" went from 61 to 222.
- **Of the 20 requests that still show nothing, 14 had no loop past the green
  bar** in 49 to 90 candidates: Cambridge 20, Leeds 20, Manchester 40,
  Liverpool 20 and 40, Nottingham 20 and 60, Birmingham 20 and 40, Norwich 20,
  Brighton 20, Swansea 60, Belfast 60, Totnes 20. In 12 of them 13 to 45
  loops were in the window; none was 15% green (10% for short walks).
- The other 6 have 1 to 12 loops past the green bar, hidden by the strict
  bar (Inverness 40: 12 past the green bar, 0 shown at 50% road, 1 at 60%) or
  too alike.
- Brighton 20 had 90 loops and none in the window; Cambridge 20, Inverness 20
  and Ambleside 40 had one each. The seafront and the river leave GraphHopper's
  round trips far off the length. That is calibration (GH-CAL), not count.

So the remaining shortfall needs one of: a route source that finds more green
in city centres, a lower green bar there, or the 60% road setting
(STRICT-LIVE). None is in this change.

## Top-ups

| Run | Worker calls | Calls per request | Requests that needed a top-up | Loops judged per request (mean / median / max) |
| --- | --- | --- | --- | --- |
| Before | 211 | 2.34 | 79 | 24.9 / 24 / 36 |
| After (app) | 177 | 1.97 | 55 | 49.5 / 49 / 90 |

The app's top-up policy (2 up to 45 minutes, 1 above) **stays**: a second
top-up at 60 minutes added 1 request with 3 loops in 30 (60% to 63%) and 3
loops shown. Most loads now stop after their first call (35 of 90 show 3 from
it, against 11).

## The ferry loops

The first "after" run went wrong at Liverpool Pier Head, 60 minutes: 10 of 30
GraphHopper calls timed out after 8 s, the next calls did too, and the
breaker tripped, so the next 30 requests got 502s. The Worker log showed it.
One of those seeds, sent straight to GraphHopper:

| Request (Liverpool Pier Head, 4,400 m, seed 2, heading 275 degrees) | Status | Time | Length | Nodes visited |
| --- | --- | --- | --- | --- |
| As sent today | 200 | 2.56 s | **1,108 km** (ferry, ford, tunnel) | 2,017,550 |
| With `road_environment == FERRY -> 0` | 200 | **0.09 s** | 5.9 km | 6,522 |
| With `max_visited_nodes: 100000` | 400 | 0.16 s | none | (capped) |

- A westward waypoint lands in the Mersey, and GraphHopper reaches it by
  ferry. **The production Worker already returns these**: the baseline had
  52 loops over 3x the target in 17 of 90 requests (Greenwich, Cambridge,
  Liverpool, Aberdeen, Inverness, Ambleside, Totnes and more), 25 of them
  over 5x. To score one, the app loads every map tile under its box: about 18,000
  at zoom 14 for the 849 km loop at Liverpool 40 minutes. With 8 to 12
  seeds a load it was rare. With 30 seeds it timed out loads.
- The ferry rule goes with every request (`GRAPHHOPPER_REQUEST_MODEL`).
  GraphHopper merges it into the profile's model, so only ferry edges
  change. Checked: of 1,623 loops present in both after runs, 1,526 are
  identical. The 97 that differ are at Bristol Harbourside, Greenwich, Leeds
  and Liverpool, the places with ferries. With the rule, the after run had
  no timeouts, no non-200 and no loop over 2x.
- The Worker also drops loops outside **0.85x to 2x** the target and
  returns them as `emptySeeds`. Trimming only shortens a loop, and the bucket
  is at most 5% from the walker's target, so a loop under 0.85x can never
  reach the window. Over 2x, none did: in-window loops were routed at 0.89x
  to 1.48x before (658 of 2,296 loops) and 0.88x to 1.78x after (1,703 of
  4,764). Before, 17% of all loops were outside 0.85x to 2x
  (`pipeline/spikes/more-loops-lengths.ts`):

| Length as routed / bucket (before) | Loops | Share | In the window after trimming |
| --- | --- | --- | --- |
| under 0.85 | 248 | 11% | 0 |
| 0.85 to 0.90 | 163 | 7% | 5 |
| 0.90 to 1.00 | 352 | 15% | 221 |
| 1.00 to 1.20 | 623 | 27% | 392 |
| 1.20 to 1.50 | 452 | 20% | 40 |
| 1.50 to 2.00 | 311 | 14% | 0 |
| 2.00 to 3.00 | 97 | 4% | 0 |
| over 3.00 | 50 | 2% | 0 |

## Limits checked

| Limit | Value (source) | Before | After |
| --- | --- | --- | --- |
| Subrequests per request, Workers Free | 50; **Cache API calls share them** (limits page, read 2026-10-30) | cold call 40 (12 reads, 12 calls, 12 writes, 4 D1) | cold call **36** (1 block read, 30 calls, 1 block write, 4 D1); measured 35 to 36 on every call |
| Worst case (GraphHopper fails, ORS falls back) | 50 | 50 or 51 (spend.md) | **48 to 49**: 2 block reads, 29 calls, up to 2 writes, ORS 12, D1 at most 5 (`loops.test.ts`) |
| D1 as subrequests | Counted, though the page lists a separate 1,000 for internal services | 4 to 5 | unchanged |
| Simultaneous connections | 6 waiting for headers; the rest queue | 12 calls: 2 waves | 30 calls: 5 waves of 10 to 30 ms (GH-EV), inside GraphHopper's 3 s share |
| CPU per request, Workers Free | 10 ms | cold p50 0.6 to 0.9 ms, p90 1.1 to 2.5, p99 up to 5.7; warm 0.2 to 0.4 | cold p50 **1.2 to 2.8 ms**, p90 1.9 to 3.9, p99 3.5 to 11 (GC); warm 0.2 to 1.0 |
| Worker wall time (local `wrangler dev`, its log) | GraphHopper 3 s share, 8 s request deadline | p50 45 ms, p90 60 ms, max 3.1 s | p50 76 ms, p90 110 ms, max 1.2 s |
| Response body (uncompressed; Cloudflare compresses JSON) | none | p50 37 KB, max 684 KB (a ferry loop) | p50 86 KB, max 191 KB |
| `GRAPHHOPPER_DAILY_BUDGET` | our own fixed-price server | 30,000 | **450,000**: 15,000 charged calls (the loops cap at 2 rows) x 30, so the loops cap stops loads first (`spend.test.ts`). 1.3 to 3.8 core-hours of the box's 96 a day, about 5 GB a day of Oracle's 10 TB a month |
| `ORS_DAILY_BUDGET` | the key's 2,000 a day | 1,800 | 1,800 (unchanged) |
| Loops cap (D1 rows) | D1 free 100k writes a day | 30,000 | 30,000 (unchanged: rows per call do not depend on the pool) |
| GraphHopper fail-open (D1 down) | per isolate | 240 a minute (20 fan-outs of 12) | 600 a minute (20 fan-outs of 30) |
| Body size limit (requests) | 2 KiB | 256 excluded seeds | unchanged; `seedsFrom` keeps the list under 256 |

CPU is from `apps/worker/bench/cpu.ts` (the Worker's own app in Node, real
GraphHopper answers, 200 runs after warming; D1 and HMAC left out), at
Clapham Common, Hampstead Heath and Covent Garden (`gh-cal-starts.json`
0, 1, 6):

| Start, target | Before: pool, cold p50 / p90 / p99 | After: pool, cold p50 / p90 / p99 | After: warm p50 |
| --- | --- | --- | --- |
| Clapham, 20 min | 12: 0.68 / 2.31 / 4.91 ms | 30: 1.33 / 3.61 / 6.59 ms | 0.39 ms |
| Clapham, 40 min | 12: 0.64 / 1.12 / 3.24 | 30: 1.37 / 1.94 / 3.45 | 0.49 |
| Clapham, 60 min | 8: 0.66 / 1.11 / 2.69 | 30: 2.10 / 2.68 / 3.94 | 0.82 |
| Hampstead, 20 min | 12: 0.86 / 2.49 / 5.65 | 30: 1.73 / 3.86 / 11.03 | 0.50 |
| Hampstead, 40 min | 12: 0.82 / 1.24 / 3.19 | 30: 1.93 / 2.45 / 5.50 | 0.72 |
| Hampstead, 60 min | 8: 0.74 / 1.14 / 3.17 | 30: 2.53 / 3.12 / 4.40 | 1.03 |
| Covent Garden, 20 min | 12: 0.71 / 2.42 / 4.83 | 30: 1.16 / 3.43 / 7.38 | 0.21 |
| Covent Garden, 40 min | 12: 0.91 / 1.34 / 3.04 | 30: 1.76 / 2.18 / 4.67 | 0.58 |
| Covent Garden, 60 min | 8: 0.79 / 1.20 / 2.64 | 30: 2.81 / 3.18 / 3.88 | 0.89 |

**The client** judges more loops: `rankLoops` in Node took p50 40 ms, p90
89 ms, max 148 ms per ranking (was 25 / 48 / 98 ms), about 1 ms a loop.
Expect several times that on a phone (a 90-loop ranking near 1 s on a slow
one). Tiles are loaded once per area, as before.

## Deploy notes

- **Deploy the Worker first, then the app.** An old app on the new Worker
  gets 30 loops a call and ignores `emptySeeds`: it works, and its top-ups
  may ask again for a few empty seeds (cached as empty, so no GraphHopper
  call). A new app on the old Worker sends `seedsFrom` only past 256 seeds,
  which the old Worker ignores.
- **The cache** for GraphHopper moves to new keys (`loops/v6-block30`).
  The old per-seed GraphHopper entries are never read again and expire within
  24 h. ORS entries keep their keys.
- **No GraphHopper server change is needed**: the ferry rule travels with
  each request. Later, it can move into
  `services/graphhopper/models/foot-green-tuned.json` (that needs the weekly
  build, since the profile is part of the graph).
- **Watch after deploy**: `wrangler tail` CPU on `POST /loops` (expect p99
  under 10 ms), the log's `upstreamStatuses` (no status 0) and `empty`, and
  the GraphHopper box's CPU (`docker stats`). If CPU nears the limit,
  `GRAPHHOPPER_POOL` in `apps/worker/src/select.ts` is the one number to
  lower.
- The Cache API on `*.workers.dev` may do nothing (spend.md). Then every load
  is a full fan-out. That costs GraphHopper time, never money, and the
  budget's 450,000 a day still holds.

## Reproduce

```
# apps/worker/.dev.vars: GRAPHHOPPER_URL, GRAPHHOPPER_TOKEN (and LIMITS_SECRET); never committed
pnpm --filter @offlead/worker exec wrangler d1 migrations apply offlead --local
pnpm --filter @offlead/worker exec wrangler dev --port 8789
pnpm --filter @offlead/pipeline exec tsx spikes/strict-live.ts --worker http://localhost:8789 \
  --origin http://localhost:5175 --out more-loops-after2 --delay-ms 1000 --top-ups 2
#   (the app's top-ups: copy raw/ to another --out and run with --offline-worker, no --top-ups)
pnpm --filter @offlead/pipeline exec tsx spikes/more-loops-report.ts --run before=more-loops-before \
  --run after=more-loops-after2-app --log after=<wrangler dev log>
pnpm --filter @offlead/pipeline exec tsx spikes/more-loops-lengths.ts --out more-loops-before
GH_TOKEN=... pnpm --filter @offlead/pipeline exec tsx ../apps/worker/bench/cpu.ts \
  --gh https://<host> --starts spikes/gh-cal-starts.json --start-index 0
```

Files: `summary-before.csv`, `summary-after.csv` (one row per place and
target: candidates, in window, past the green bar, loops shown per setting,
calls; place names and counts only), [`lessons.md`](lessons.md).
