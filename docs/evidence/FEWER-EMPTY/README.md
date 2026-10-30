# FEWER-EMPTY · Fewer loop searches with no loops (decision 70)

**Question.** After MORE-LOOPS (30 GraphHopper loops a call), 54% of searches
show 3 loops and 22% show none. The owner's targets: **8% or fewer with no
loops, 70% or more with 3**, on the same 30 places x 20, 40 and 60 minutes,
against the production Worker, without showing bad loops.

**Answer: 8% with none (was 22%), 78% with 3 (was 54%).** No search shows fewer
loops than before. Three changes, decision 70:

1. **The green bar follows the green round the start.** Where the ground within
   500 m of the start is less green than the usual bar (15%, or 10% up to 45
   minutes), the bar is that share, never under 3%. A loop must be at least as
   green as the ground round it. City centres have 1 to 4% green within 500 m.
2. **Loops up to 60% road may fill a gap** (decision 57's limit is 50%).
3. **A top-up asks for the length that centres the loops already received.**
   GraphHopper's round trips run long or short by place (Ambleside 40 minutes
   came back at 1.6 times the target, Brighton Pier 20 minutes at 0.86). A top-up
   now asks for 1 / median of the lengths received, 60 to 140% of the usual
   length (`lengthPercent`). That put 32% of loops in the window, against 20%
   for the same top-up at the usual length.

For 1 and 2, loops that clear every usual bar are always picked first, the
greenest band first (C6: "so long as we're favouring the higher number ones").
The app keeps topping up until 3 clear the usual bars, so a less green or
roadier loop only fills a gap that the top-ups could not fill.

| Run | 3 loops | 2 | 1 | 0 | **Share with 3** | **Share with 0** | Loops shown | Worker calls |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Before (main, production) | 49 | 5 | 16 | 20 | **54%** | **22%** | 173 | 177 |
| **After (decision 70)** | **70** | 6 | 7 | **7** | **78%** | **8%** | **229** | 177 |
| After, bars only (no length scale) | 69 | 5 | 8 | 8 | 77% | 9% | 225 | 177 |

The 7 searches still empty are all 20-minute walks: Liverpool Pier Head,
Birmingham New Street and Nottingham Old Market Square (every loop in the
window 0% green), Brighton Pier (4 loops in the window, 0% green and mostly on
ways GraphHopper classes as neither road nor path, along the front),
Ambleside and Totnes (60 to 92% on roads), and Cambridge Market (5 in the
window in 41, all 0% green; its lengths jump between 0.6 and 1.6 times the
target). None of them has a loop that should be shown.

## Method

- **The production Worker** (`POST /loops`, `Origin: https://offlead.pages.dev`),
  one request at a time, at least 1.1 s apart. **236 requests in all**: 1 probe,
  189 for "before", 46 for the scaled top-ups. No 429, 503 or error.
- **Before**: `pipeline/spikes/strict-live.ts --top-ups 2`: the same 30 public
  places x 20, 40 and 60 minutes as STRICT-LIVE and MORE-LOOPS (grid square and
  bucket as the app sends them, scored against the walker's own target). Each
  request's first call and two top-ups were fetched once and saved; the app's
  load was then replayed offline (`fewer-empty.ts`): the first call, then top-ups
  (2 up to 45 minutes, 1 above) while fewer than 3 loops pass. The "before" row
  reproduces MORE-LOOPS' "after" exactly (49 / 5 / 16 / 20).
- **After** (`fewer-empty-adapt.ts`): each request's first call is the saved
  "before" call. While fewer than 3 loops clear the usual bars, it tops up as the
  new app does. A top-up whose length scale is 1 is the saved "before" top-up.
  A scaled top-up was sent to the production Worker (which has no
  `lengthPercent` yet) as the bucket the scale gives (`targetBucket(bucket x
  scale)`), so GraphHopper got 0.75 x that, the length the new Worker asks
  for. The scale is quantised by the bucket step (the scales sent were 0.60 to
  1.14).
- **Scoring**: the app's own `rankLoops` on OpenFreeMap tiles (green, roads,
  places), started at the square's centre. The replay's picks match
  `rankLoops`' own in **all 90 pools**, before and after (the spike's
  cross-check).
- **Green round the start** (`greenAround` in core): the share of about 800 grid
  points within 500 m of the start that fall in a green polygon (the same
  polygons scoring uses). 0.02 to 0.34 ms in Node; it runs once per ranking.

## 1. Why searches came back empty or thin (before)

41 of 90 searches showed fewer than 3 loops. For each, where its in-window
loops went (per-request table: `fewer-empty.ts` output, and `per-request.csv`):

| Main cause | Searches | Examples |
| --- | --- | --- |
| **Green bar**: most loops in the window are under 10 or 15% green | 31 | Leeds, Manchester, Liverpool, Nottingham, Birmingham, Norwich, Sheffield, Glasgow, Aberdeen, Belfast, Brighton 40 and 60, Swansea 60, Totnes 20 |
| **Length**: 5 or fewer loops in the window | 6 | Brighton Pier 20 (0 of 90; 72 were 10 to 20% off, nearly all short), Ambleside 40 (1 of 65, median 1.6x), Cambridge 20 (1 of 49), Inverness 20 (1 of 69), Clapham Common 20 (3 of 76), Totnes 60 |
| **Roads** (over 50%) | 3 | Totnes 40 (17 hidden), Ludlow 40 (11), Ambleside 20 (6, 78% road) |
| Too alike | 1 | Swansea Marina 20 |

- **Green.** In the green-limited searches the green within 500 m was 0 to 6%
  (Oxford Carfax 19% and Totnes 12% aside), and the median loop in the window
  was 0 to 11% green. Out-and-back hid almost nothing (1 loop).
- **Length.** Of all 4,764 loops fetched, 36% were inside +-10%, 27% within
  10 to 20% of it (15% short, 12% long) and 37% further out. Per search, the
  median length / target ran from 0.86 (Brighton 20) to 1.6 (Ambleside 40).
  The window share was highest where the median sat at 0.95 to 1.05 (30 to 72%
  of a first call's loops) and fell to 0 to 23% at 1.3 and over. So the factor is
  right on average (median of medians 1.05 to 1.07) but **wrong by place**:
  seafronts and rivers cut round trips short, valleys and long blocks make them
  long. One flat factor cannot fix that; asking again at a corrected length can.

## 2. Length: the scaled top-up

`loopsLengthScale` (core): the median of (length after trimming / target) of
every loop received, each undone by the scale its call asked for. Inside 0.92
to 1.08 the scale stays 1; otherwise it is 1 / median in steps of 0.05,
between 0.6 and 1.4. The app sends it as `lengthPercent` on a top-up; the
Worker asks GraphHopper for `0.75 x bucket x scale` and still judges the loop
against the bucket (kept from 0.85 to 2 times).

46 top-ups were scaled. Against the same top-up at the usual length (the
"before" run fetched both top-ups for every search; `scaled-top-ups.csv`):

| | Calls with the median within 0.92 to 1.08 | Loops in the window | Usable (in the window, 3% green or more, not out-and-back) |
| --- | --- | --- | --- |
| Usual length | 9 of 46 | 216 of 1,085 (20%) | 161 |
| **Scaled** | **31 of 46** | **334 of 1,035 (32%)** | **257** |

- The correction is roughly proportional: medians of 1.22 to 1.6 came back at
  0.96 to 1.12 (Inverness 20: 0 to 6 in the window; Ambleside 40: 0 to 8;
  Hebden Bridge 40: 2 to 10). It sometimes overshoots (Cambridge 20 at 0.69:
  1.26 to 0.64; Bath 40: 1.32 to 0.81), as a single 30-loop draw is noisy, and
  the next top-up re-estimates from every loop received.
- **On the loops shown it is worth less than the bars**: 3 searches gained
  (Clapham Common 20: 1 to 3; Ambleside 40: 0 to 2; Totnes 60: 2 to 3) and one
  lost one (Liverpool Pier Head 60: 3 to 2; its scaled call had 3 usable loops
  against 7 at the usual length). Most thin searches were green-limited, not
  length-limited.
- A static spread of factors per seed (the brief's suggestion) was not
  shipped: GH-CAL measured it in London ("two lengths", 1.0x and 0.85x) and it
  put fewer loops in the window, because each round trip is already a wide
  draw. The bias here is per place, which a spread cannot correct.

## 3. Green bar where little is green

| Policy (after run, scaled top-ups) | Share with 3 | Share with 0 | Loops added over the usual bars | Median green of those | Under 5% green |
| --- | --- | --- | --- | --- | --- |
| Usual bars | 54% | 20% | | | |
| Green bar = green within 500 m, at least 3% (road 50%) | 72% | 11% | 41 | 0.07 | 7 |
| Road fill to 60% only (usual green bar) | 60% | 18% | 10 | 0.20 | 0 |
| **Both (decision 70)** | **78%** | **8%** | **52** | **0.09** | **8** |
| Both, at least 5% green | 76% | 9% | 48 | 0.10 | 0 |
| Both, no floor | 79% | 8% | 53 | 0.08 | 9 |
| 5% green everywhere (greener first) | 70% | 10% | 39 | 0.08 | 0 |

- **The loops added** (52): median 9% green, 29% road, 66% on paths, 0%
  retraced. They are city-centre canal, riverside and pedestrian loops:
  Manchester Piccadilly 40 minutes, just under 5% green, 8% road, 90% path; Birmingham
  New Street 40, 4% green, 35% road, 62% path; Belfast City Hall 60, 3% green,
  18% road, 82% path. The full list of loops shown under 5% green or over 50%
  road is in the spike's output (18 loops: 8 under 5% green, all in city
  centres with 1 to 4% green within 500 m; 10 at 51 to 60% road with 8 to 31%
  green, in Totnes, Ludlow and Inverness).
- **Why 3% and not 5%.** The 5% floor misses the 8% target by one search
  (Liverpool Pier Head 40: its best loop is 4% green, 50% road, 50% path). The
  floor matters only where the ground is under 5% green; there it lets a loop
  through that is at least as green as its surroundings. Both are measured
  above; moving the floor is one constant (`SPARSE_GREEN_MIN_SHARE`).
- **Why the green round the start, not a flat lower bar.** A flat 5% bar would
  also lower it where there is green to be had (Clapham Common, Hampstead
  Heath), and fill gaps there with grey loops. Following the ground keeps the
  usual bar wherever the area has 10 to 15% green or more: suburbs, parks and
  villages are unchanged.
- **By target and place:**

| Group | Searches | Before: with 3 / with 0 | After |
| --- | --- | --- | --- |
| 20 min | 30 | 43% / 33% | 50% / 23% |
| 40 min | 30 | 63% / 13% | **90% / 0%** |
| 60 min | 30 | 57% / 13% | **93% / 0%** |
| City centre | 57 | 56% / 19% | 81% / 7% |
| Suburb, park | 9 | 100% / 0% | 100% / 0% |
| Seaside | 6 | 17% / 33% | 50% / 17% |
| Market town | 9 | 0% / 44% | 56% / 11% |
| Village | 9 | 78% / 11% | 78% / 11% |

## 4. Road limit

Step 4 was needed: without it the best mix (the green bar and the length
scale) reached 72% with 3 and 11% with none. Filling with loops up to 60% road
adds 10 loops on its own (median 20% green, 54% road, 12% on park paths:
STRICT-LIVE's "arguably reasonable" 50 to 60% band), and together with the
green bar 10 of the 52 added loops are 51 to 60% road (Totnes, Ludlow,
Inverness). Loops over 60% road stay hidden; so do loops that cross themselves
more than twice.

## What changed

| Where | Change |
| --- | --- |
| `packages/core/src/scoring.ts` | `minGreenShareFor(target, greenAround?)` (the bar follows the green round the start, never under `SPARSE_GREEN_MIN_SHARE` = 3%); `FILL_MAX_ROAD_SHARE` = 0.6 and a `maxRoadShare` option; `loopTier` (pickBest takes loops that clear the usual bars first, greenest band first); `clearsUsualBar`. With no new options, `pickBest` picks exactly as before. |
| `packages/core/src/geometry.ts` | `greenAround(areas, centre, radius)`. |
| `packages/core/src/grid.ts` | `loopsLengthScale` and its limits. |
| `packages/core/src/api.ts` | `LoopsRequest.lengthPercent`: optional, 60 to 140 in steps of 5. |
| `apps/web/.../rankLoops.ts` | Ranks with the decision 70 bars; returns `usualLoops` and `greenAround`. |
| `apps/web/.../useLoops.ts` | Tops up while fewer than 3 clear the usual bars (was: fewer than 3 shown); each top-up sends `lengthPercent`. |
| `apps/worker` | GraphHopper asks for `lengthPercent` / 100 of the usual length; scaled loops are cached under their own block key (`&s=`; the usual key is unchanged); ORS ignores it; the log line gains `lengthPercent` (a number). |
| Spikes | `fewer-empty.ts` (score once, replay policies, diagnosis), `fewer-empty-adapt.ts` (the scaled top-ups against the production Worker), `fewer-empty-compare.ts`; the 30 places moved to `strict-live-places.ts`. |
| SPEC | Decision 70; F3's quality bar and top-up text. No copy changed (DESIGN.md section 9 untouched). |

## Limits checked

- **Decision 67 holds.** `lengthPercent` is computed from the loops the
  Worker sent for the square and bucket, never from the walker's position; two
  walkers in one square asking for one bucket send the same one. Nothing new is
  logged but the number.
- **Subrequests (Workers Free 50).** Unchanged: a scaled top-up reads and writes
  its own block, as an unscaled one does (cold call 36). Tests unchanged and
  passing (`loops.test.ts`).
- **GraphHopper and the caps.** No extra calls: a top-up is still 30 seeds, and
  the app makes no more top-ups than before (2 up to 45 minutes, 1 above). Loads
  that already showed 3 from loops under the usual bars may now top up; across
  the 90 searches the replay made 177 calls before and after. Scaled blocks are
  cached apart from unscaled ones, so a square can hold up to two sets of
  entries per block for 24 h.
- **Worker CPU.** One multiplication per call.
- **Phone CPU.** `greenAround` is under 0.4 ms in Node per ranking; the tiers are
  a sort key.
- **Production requests**: 236 of the 300 allowed, one at a time.

## Deploy notes

- **Worker first, then the app.** An old Worker ignores `lengthPercent` (Zod
  strips unknown keys), so a new app on it gets usual-length top-ups and the
  bars still work: about 77% / 9% (the "bars only" row). A new Worker serves old
  apps exactly as before (no `lengthPercent`, same cache keys).
- Nothing to migrate; no cache version change.
- After deploy: `wrangler tail` on `POST /loops` should show `lengthPercent`
  values other than 100 on some top-ups only.

## Reproduce

```
pnpm --filter @offlead/pipeline exec tsx spikes/strict-live.ts --out fewer-empty-before --top-ups 2 --delay-ms 1100
pnpm --filter @offlead/pipeline exec tsx spikes/fewer-empty-adapt.ts --before fewer-empty-before --out fewer-empty-after
pnpm --filter @offlead/pipeline exec tsx spikes/fewer-empty.ts --run fewer-empty-before --rescore
pnpm --filter @offlead/pipeline exec tsx spikes/fewer-empty.ts --run fewer-empty-after --rescore
pnpm --filter @offlead/pipeline exec tsx spikes/fewer-empty-compare.ts --csv ../docs/evidence/FEWER-EMPTY/per-request.csv
```

The first two call the production Worker (about 190 and 46 requests); the rest
read the saved responses in the ignored `pipeline/out/`. Files:
`per-request.csv` (one row per place and target: calls, candidates, in window,
loops shown before and after, and after without the length scale; place names
and counts only), `scaled-top-ups.csv` (each scaled top-up against the same
top-up at the usual length), [`lessons.md`](lessons.md).
