# GH-CAL: GraphHopper loop-length calibration, short to long

London only. Eight public starts (`pipeline/spikes/gh-cal-starts.json`):
Clapham Common, Hampstead Heath, Victoria Park, Greenwich Park, Wandsworth
Common, Regent's Park, Covent Garden (dense streets) and Crystal Palace Park,
roughly zones 1 to 4. Targets are 15, 20, 30, 40, 50 and 60 minutes at 72 m a
minute (1,080 to 4,320 m). Every loop is the Worker's own request
(`graphHopperLoopBody`: `round_trip.points` 4, golden-angle headings, the
`foot_green_tuned` profile) to a local GraphHopper 11.1 on the London graph
(port 8998), measured **after core's `trimCandidate`**, the length the client's
window judges. A "cell" is one start and one target. The goal is **at least 3
loops within +-10% from 16 candidates in at least 80% of cells**.

## What I found (read this first)

1. **The median was not the problem.** The old fit (1.25 + 0.26 / km) gave a
   median of 1.07 to 1.10 times the target at 15 and 20 minutes and 0.98 to 1.02
   from 30. The 12 of 16 outside the window at 20 minutes is what a **wide spread**
   looks like: one GraphHopper round trip is a draw whose length after trimming
   runs from about 0.8x to 1.7x the target at 20 minutes (10th to 90th
   percentile), and only **15 to 20% of draws land in +-10%** at 15 to 20 minutes
   (30 to 48% at 30 to 60). No fit can change that much; it can only centre it.
2. **The best centre is the mode, not the median.** The spread is right-skewed, so
   asking for the median-1.00 length puts the target in its thin left tail. Asking
   for **three quarters of the target at every length** (overshoot 4/3) put the
   most loops in the window at all six targets. The median then reads 1.2 to 1.3
   at 15 and 20 minutes and 1.0 from 50.
3. **A start's own bias matters as much.** Median ratio at 15 minutes runs from
   0.88 (Covent Garden) to 1.68 (Crystal Palace Park), whatever the calibration.
   At 20 minutes one start sits at +16% (Clapham Common) and another at -23% (Covent Garden).
4. **Neither suggested option helps** (`round_trip.points` 3 for short targets;
   two request lengths). Details and numbers below.
5. **16 candidates cannot reach the goal at 15 to 20 minutes**, whatever the fit.
   With the best calibration, 16 loops give at least 3 in the window in about
   **83% of cells overall, but 62% at 15 minutes and 70% at 20**. More draws are
   what move it. I shipped what the free plan's 50 subrequests allow (12 loops
   generated per 8 returned, up to 45 minutes): **90% overall, 74% at 15 minutes,
   83% at 20** (expected). **One more hook top-up at short targets, 28 draws in all,
   gives 97% overall and 91% / 96% at 15 / 20 minutes.** That is a web-hook
   change, so I did not make it (see "Open issues").

## Before and after

All "expected" figures come from 32 seeds per cell: the share of cells with at
least 3 in the window if N loops were drawn from them (hypergeometric, which
removes the noise of any one draw of 8 cells). "Observed" is what actually came
back, 8 cells per target.

| Target | Before: median / loops in window / cells with 3+ (16 loops) | After, calibration only (16 loops) | After, calibration and 12-of-8 pool (20 draws) | After, observed through the Worker (POST + 1 top-up) |
| --- | --- | --- | --- | --- |
| 15 min | 1.10 / 17% / 5 of 8 (expected 55%) | 1.22 / 21% / expected 62% | expected **74%** | 1.12 / 26% / 5 of 8 |
| 20 min | 1.07 / 20% / 4 of 8 (expected 52%) | 1.15 / 23% / expected 70% | expected **83%** | 1.10 / 20% / 4 of 8 |
| 30 min | 1.00 / 34% / 8 of 8 (expected 86%) | 1.05 / 37% / expected 87% | expected **95%** | 1.04 / 38% / 8 of 8 |
| 40 min | 1.02 / 33% / 7 of 8 (expected 82%) | 1.03 / 30% / expected 83% | expected **89%** | 0.99 / 48% / 8 of 8 |
| 50 min | 0.99 / 48% / 8 of 8 (expected 95%) | 1.00 / 40% / expected 95% | expected **99%** | 0.99 / 46% / 7 of 8 |
| 60 min | 0.98 / 37% / 8 of 8 (expected 97%) | 0.98 / 41% / expected 100% | expected **100%** | 1.01 / 42% / 8 of 8 |
| **All** | 40 of 48 = 83% (expected **78%**) | expected **83%** | expected **90%** | 40 of 48 = **83%** |

- "Before" is the Worker as it was: seeds 0 to 15 at `1.25 + 0.26 / km`, 16 seeds
  sampled directly ([`samples-before.csv`](samples-before.csv)). "Loops in window"
  is the share of all draws inside +-10% (the last column: of the 16 returned).
- "Observed" is [`samples-after.csv`](samples-after.csv): a real `POST /loops` per
  cell, then the one top-up the hook makes (`excludeSeeds` = what came back),
  through `wrangler dev` on port 8794. The 8-cell counts move by a cell or two
  between draws, which is why the expected column is the better guide: the observed
  83% is the same as before, the expected figures are +5 points (calibration) and
  +12 (calibration and pool).
- The Worker snaps the start to 3 decimals (about 100 m), so its loops are not the
  direct samples' loops; the distribution is the same.
- 90 and 120 minutes (6,480 and 8,640 m), 16 seeds: median 1.01 and 1.03 (before
  1.03 and 1.03), 51% and 57% in the window (before 49% and 54%). The flat 4/3
  holds there too ([`raw/long-0.77.csv`](raw/long-0.77.csv),
  [`raw/long-legacy.csv`](raw/long-legacy.csv)).

## The fit

**`graphHopperOvershoot() = 4/3`, so `round_trip.distance = target x 0.75`.** It
takes no target now: it is flat.

How I got there. Loops in the window, by how much of the target I asked for (m =
request / target), points 4, 8 starts x 32 seeds per target
([`raw/m32-*.csv`](raw), `eval --strategy mult:<m>:4`):

| m (ask for) | 15 min | 20 min | 30 min | 40 min | 50 min | 60 min | Median at 15 / 20 / 50 min |
| --- | --: | --: | --: | --: | --: | --: | --- |
| 0.60 | 15% | 15% | 23% | 23% | 23% | 21% | 0.97 / 1.02 / 0.83 |
| 0.67 | 18% | 19% | 29% | 28% | 27% | 30% | 1.12 / 1.08 / 0.90 |
| **0.75** | **21%** | **23%** | **37%** | **30%** | **40%** | **41%** | 1.22 / 1.15 / 1.00 |
| 0.77 | 20% | 20% | 36% | 29% | 39% | 38% | 1.30 / 1.16 / 1.02 |
| 0.83 | 19% | 18% | 33% | 30% | 34% | 43% | 1.36 / 1.21 / 1.11 |
| median-1.00 fit (1.20 + 0.45 / km) | 16% | 17% | 32% | 30% | 39% | 38% | 1.01 / 1.08 / 1.00 |
| old fit (1.25 + 0.26 / km) | 18% | 20% | 34% | 29% | 39% | 37% | 1.12 / 1.09 / 1.00 |

- m = 0.75 is the best, or within 2 points of the best, at every target. A parabola through 0.67,
  0.75 and 0.83 peaks at 0.77; 0.75 and 0.77 are not distinguishable, and 3/4 is
  the simpler number.
- **Median or share?** I fitted the median first. The overshoot that centres it is
  1.63 at 15 and 20 minutes, 1.41 at 30, 1.38 at 40, 1.32 at 50 and 1.31 at 60, about
  `1.20 + 0.45 / km`: the "median-1.00" row above (median 1.01, 1.08, 1.00, 1.04, 1.00,
  1.02). Its in-window share and expected cells (41% at 15 minutes, 47% at 20, against
  62% and 70% for m = 0.75) are worse, because the loops pile up below their median. The brief asked for both; they disagree at
  short targets and I went with the share, since that is what the window judges.
  From 30 minutes up the two fits agree to within a few points.
- Why short loops overshoot so much (1.6 at 15 and 20 minutes), likely causes that I
  did not isolate: the start leg and the way home are a fixed length and a larger
  part of a short walk, and the `foot_green_tuned` profile's path boosts add detours.
  Spur trimming is not the main one: it hits 63% of loops but cuts a median of 2.5%
  (10th percentile 15%).
- A flat factor is also close to the **old** one above 4 km (1.25 + 0.26 / km is
  1.30 at 5 km), which is why long loops did not change.
- **The ORS calibration is untouched** (`orsOvershoot`, 1.025 + 0.54 / km, still
  falling with length). A test pins that the two do not mix.

## Options tried

16 seeds x 8 starts per target, loops sampled directly, points 4 unless stated.
Columns: loops in window / cells with 3+ in the window of 8, for 15, 20, 30, 40, 50
and 60 minutes.

| Option | In window | Cells with 3+ | All cells | Verdict |
| --- | --- | --- | --- | --- |
| Old fit, 16 seeds | 17 20 34 33 48 37 | 5 4 8 7 8 8 | 40 of 48 | Before |
| Median fit (1.20 + 0.45 / km) | 16 14 35 34 47 37 | 4 1 7 7 8 8 | 35 of 48 | No better than before |
| m = 0.75 | 20 22 38 34 49 40 | 4 6 7 7 8 8 | 40 of 48 | **Chosen** |
| **(a)** points 3, same fit | 15 14 31 29 38 37 | 4 4 8 6 6 7 | 35 of 48 | Rejected: in window equal or lower |
| (a) points 3, m = 0.75 | 22 12 34 32 36 38 | 4 2 8 6 6 7 | 33 of 48 | Rejected |
| **(b)** two lengths, 1.0x and 0.85x (odd seeds) | 15 16 28 31 34 29 | 3 3 7 7 7 7 | 34 of 48 | Rejected: fewer in window |
| (b) two lengths, 1.0x and 0.75x | 14 10 28 27 36 30 | 2 1 7 8 7 7 | 32 of 48 | Rejected |
| Adaptive: learn the start's own overshoot from 6 draws, ask the rest by it | n/a | 4 4 8 7 8 8 | 39 of 48 (with the 12-loop pool; 44 for m = 0.75 in the same offline flow) | Not shipped: no gain, and a second round trip of latency |

([`raw/fit-p3.csv`](raw/fit-p3.csv), [`raw/two-085.csv`](raw/two-085.csv), `raw/two-075.csv`,
[`raw/mult-*.csv`](raw), `gh-calibrate.ts adaptive` for the prototype. The cells column
moves by 2 or 3 between runs of the same options at 16 seeds; read the in-window share
first.)

- **(a) points 3:** its loops overshoot less (median 0.95 at the same fit), but the
  **spread is the same** (90th over 10th percentile at a 1,000 m request: 2.5 at points 3, 2.4 at 4, 2.5 at
  5, 2.3 at 6, 2.8 at 2: [`raw/grid.csv`](raw/grid.csv),
  [`raw/grid-points.csv`](raw/grid-points.csv)), so there is nothing to gain once the
  length is re-centred. Points 4 stays.
- **(b) two lengths:** with a spread this wide each loop is already a draw from a
  broad distribution; mixing two lengths just thins both. It helps only if starts
  were biased in one fixed direction, and they are biased both ways.
- **Same seed, other length:** a seed asked for a different length is a different
  loop (log-ratio residual of 0.3 to 0.4 against 0.3 to 0.4 between seeds), so one
  loop cannot be "corrected" by re-asking. That is also why the adaptive prototype
  gains little.

## What shipped (Worker)

| Change | Where | Why |
| --- | --- | --- |
| `graphHopperOvershoot()` is a flat 4/3 | `apps/worker/src/router/graphhopper.ts` | The fit above. Tests pin the request lengths at every target (810, 1,080, 2,160 and 3,240 m for 15, 20, 40 and 60 minutes) and that the ratio is 0.75 from 500 m to 12 km. |
| `graphHopperLoopBody` exported | same | The calibration spike sends the Worker's own request, not a copy of it. |
| **Pool of 12 for 8** up to 3,240 m (45 minutes): `poolSize`, `selectByLength` | `apps/worker/src/select.ts`, `loops.ts` | One round trip is a wide draw; generate 1.5x the loops and return the 8 that suit the window: those inside +-10% **after core's spur trimming** first (lowest seed first, so headings stay spread), then the nearest. Candidates are returned as GraphHopper sent them. Only GraphHopper; ORS keeps `count`. |
| Cache key `loops/v3` to `loops/v4` | `apps/worker/src/cache.ts` | A new calibration must not serve 24 hours of old-calibration loops. It also empties the ORS cache once. |
| `pool` in the request log line | `loops.ts` | A number, no coordinates. A test pins the log's key set. |

**Budgets.**

- *Subrequests (free plan, 50).* Each loop is a cache read, a GraphHopper call and a
  cache write. Cold, 12 loops are 36, plus about 5 for D1 and the rate limit: 41.
  With GraphHopper failing and ORS covering: 12 reads and calls, at most 2 writes,
  4 + 4 + 4 for ORS, 5 for D1: 43. A pool of 16 would be 53, which is why the pool
  is 12. A test counts real fetches and cache operations for a 15-minute request.
- *ORS.* Unchanged: at most 4 calls, only when GraphHopper returns fewer than 3
  loops (`ORS_FALLBACK_MAX_CALLS`), within the daily budget and the per-IP share
  (1,800 and 100 a day). Only the calibration of GraphHopper changed, and ORS-only
  requests still generate `count`.
- *Per-IP limit.* 6 `/loops` a minute, 30 an hour per install, 120 an hour per IP:
  unchanged, and the hook's two calls per load still allow 3 loads a minute.
- *GraphHopper load.* A load at 45 minutes or less is 12 round trips, then 8 for the
  top-up (the 4 loops left over are cached): 20, not 16 (+25%); a first call is +50%.
  12 in parallel took 0.7 to 0.9 s on this Mac (8 took 0.65 s, 16 about 1 s, 24
  about 1.5 s), well inside the 3 s GraphHopper timeout.
- *Worker CPU (free plan, 10 ms): not measured.* The extra 4 loops cost one more
  parse and trim each, and `trimCandidate` took 0.2 ms per loop in Node (80
  points), so roughly 1 to 3 ms more. Check `wrangler tail` on the deployed Worker;
  `OVERSAMPLE_FACTOR = 1` in `select.ts` turns the pool off without touching the
  calibration.

## Files

| File | What it shows | What I fixed after reviewing it |
| --- | --- | --- |
| [`samples-before.csv`](samples-before.csv) | The Worker before: 8 starts x 6 targets x 16 seeds, request length, raw and trimmed length, spurs, ratio, in window. | First read of it showed the median near 1.0 while only 17 to 48% were in the window: the problem is the spread, not the centre. |
| [`samples-after.csv`](samples-after.csv) | Through the real Worker: 8 x 6 cells, POST and top-up, 16 returned per cell, trimmed by core. | The first run used the median fit; re-run with the final calibration and pool. |
| [`wire-check-transcript.txt`](wire-check-transcript.txt) | `gh-wire-check.ts` against `wrangler dev` (:8794) and GraphHopper (:8998): 15, 20, 40 and 60 minutes at Clapham Common, cold (670 to 898 ms for 12 loops), all checks pass. | Added a short-target case: the old "median within +-15%" check does not suit a wide draw, so below 2,880 m it asks for at least 1 loop in +-10% and none above 2.5x. The old request length (2,149) in its direct heading check became 2,160. |
| [`worker-log.txt`](worker-log.txt) | The Worker's own log lines for those requests: `pool: 12`, 12 upstream statuses, no coordinates. | |
| `raw/grid.csv`, `raw/grid-points.csv` | Trimmed length by request length (350 to 4,100 m) for points 2 to 6. | |
| `raw/mult-*.csv`, `raw/m32-*.csv`, `raw/fit-*.csv`, `raw/two-*.csv`, `raw/legacy-32seeds.csv`, `raw/long-*.csv` | The sweeps behind the tables above. | |

The spike is `pipeline/spikes/gh-calibrate.ts` (starts in `gh-cal-starts.json`).
Reproduce, with GraphHopper on 8998 (from `pipeline/`):
`pnpm exec tsx spikes/gh-calibrate.ts eval --strategy legacy` (or `worker`,
`mult:0.75:4`, `fit3:1.20:0.45`, `two:1.20:0.45:0.85`), `... grid`, `... adaptive`,
and `... worker` against `wrangler dev --port 8794 --inspector-port 9294 --var GRAPHHOPPER_URL:http://localhost:8998`.

## Tests

- `router.test.ts`: the flat 4/3 and the request lengths at every target, 0.75 from
  500 m to 12 km, the request body, ORS's factor unchanged.
- `select.test.ts` (new): the pool sizes and their 45-minute edge, the free-plan
  budget, window-first selection with the lowest seed first, nearest next, nothing
  trimmed when there is nothing to drop, the trimmed length judged (a loop with a
  dead end that is out of the window raw and in it trimmed), determinism.
- `loops.test.ts`: 12 loops generated and cached for 8 returned at 45 minutes
  and under, window-first, a top-up that reuses the loops left over and calls only
  new seeds, no extra loops above 45 minutes or with ORS alone, the subrequest
  count. Tests about fallback, timeouts and the breaker moved to a 5,000 m target so
  they still generate exactly `count` loops.
- Gate: `pnpm lint && pnpm typecheck && pnpm test` pass: worker 472, web 341,
  pipeline 87, core unchanged.

## Open issues

- **Per-target 15 to 20 minutes is below 80%** (74% and 83% expected, 5 and 4 of 8
  cells observed). The cheap fix is **one more top-up in the hook at 45 minutes or
  less** (3 calls, 28 draws): expected 91% and 96% at 15 and 20 minutes, 97% overall.
  It costs 8 more GraphHopper round trips and one more call (the 6 a minute limit
  then allows 2 loads a minute). Alternatively raise `count`'s maximum
  (`packages/core/src/api.ts`, the Orchestrator's) to 16 and batch the cache
  entries so the subrequests stay under 50.
- **Starts have their own bias** (Crystal Palace Park asks for 1.5 to 1.7x at 15 and 20
  minutes; Covent Garden 0.8x). Not fixed; the adaptive prototype did not help.
- **Quality, not just length.** At 20 minutes the loops that were in the window in
  T10 were 0% green streets; the window is the necessary condition, the quality bar
  is another. Not looked at here.
- **Worker CPU on the free plan** is unmeasured (see Budgets).
- The calibration is London. Re-check it on the first UK build, where streets are
  sparser.
