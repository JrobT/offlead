# SCORING · Retrace, self-touches, spur trimming and path/road shares

**Why:** the founder said the generated loops follow roads instead of paths,
fold back on the same path and cross over themselves, and choose roads over
good park paths. The T4 scorer missed all three:

- `outAndBackRatio` only caught opposite-direction retracing, so it missed
  folds and crossings at junctions;
- there was no notion of path versus road;
- dead-end spurs weren't detected.

**What changed:** everything is in `packages/core`, pure and router-agnostic.

- `shape.ts` (new):
  - `loopShape` / `retracedShare` / `selfTouches`: any-direction retrace and
    self-touches (with hysteresis), with the shared stem from the door
    measured separately.
  - `findSpurs` / `trimSpurs`: dead ends up to `SPUR_MAX_RETURN_M` (600 m)
    in and out, including those ending in a turning circle.
  - `wayKindShares`: road, path and park-path shares from the optional
    `wayKinds`.
- `scoring.ts`:
  - `trimCandidate` cuts spurs and recomputes the distance, duration and
    way kinds. `measureLoop` and `scoreCandidates` trim before measuring.
    `ScoredLoop.candidate` is the trimmed loop; `ScoredLoop.original` keeps
    what the router sent.
  - New terms: park path, road, retraced (replaces out-and-back in the
    penalty) and self-touches (capped).
  - The quality bar uses `retraced`. The proposed `strictShape` bar is behind
    a flag.
  - `counts.trimmedOutOfWindow`, and the `shortened_by_trim` shortfall.
  - `outAndBackRatio` is no longer computed while scoring. The spike still
    writes it.
- Spike:
  - `loop-quality.ts` prints and writes the new metrics to CSV. It gains
    `--strict-shape` and `--no-way-kinds`. `--weights` now warns on unknown
    keys.
  - The fixtures generator (`synthetic-loops.ts`) now reports way kinds:
    `path` for OpenMapTiles `path`/`track`, `road` for the rest, like the
    Worker's ORS waytype mapping.
  - `render.html` shows the new columns and draws cut spurs in orange.
  - New scripts: `scoring-before-after.ts` and `scoring-bench.ts`.

All runs are **fixtures mode** (London starts, synthetic candidates routed
on the tiles' own streets and paths, offline from the tile cache). No home
area data was used. "Before" is the same command run on `50406c4` (the
commit before this change), in this worktree, before any edits.

## Two behaviour changes to decision 42 (for the SPEC update)

The bar still hides loops that are "mostly out-and-back" (≥ 25% retraced)
or "barely green" (< 15%). Retraced is now measured in any direction, which
changes two things:

1. **A loop that walks the same lap twice is now hidden.** Before, the
   second lap counted as 0% retraced, because it ran the same way. Now it
   counts as ~50% retraced (tests: `counts retracing in any direction`, and
   `hides a loop that walks its lap twice`).
2. **A lollipop's stem is free up to 120 m.** Up to 120 m of the street from
   the door, walked out and back, no longer counts as retraced. The measured
   stem runs ~8 m into the junction, so a street up to ~112 m costs nothing.
   A longer stem is charged only for the part beyond 120 m, on its way back
   (test: `makes the first 120 m of stem free`). Under the old measure, a
   300 m stem on a 1 km lollipop read 27% (hidden); now it reads 19%
   (shown, with a penalty).

## Files

| File | Shows | Review notes / what I fixed |
| --- | --- | --- |
| `test-output.txt` | Verbose Vitest: `shape`, `scoring` and `geometry` (105 tests), plus the spike tests (3) | **Round 1:** the remap test found a real bug: when a spur's exit coincided with its entry, the junction kept the spur's way kind. Fixed in `cutLine`. A nested-spur case showed that a cut whose two ends are far apart leaves a long straight join; such cuts are now rejected (join > 2r) and the next round handles them. **Review round:** see the next section. |
| `benchmark.txt` | 8 loops of 10.0–10.7 km (460–600 vertices) against 1,354 real green polygons: prepare + score + pick, 30 runs | See [Benchmark](#benchmark). Trimming is 3× slower since the review (turning-circle scan, 600 m legs). The total is still ~20 ms because `outAndBackRatio` left the scoring path. |
| `summary-before.csv` | Spike summary with the old scorer | The "before" side of the table below. |
| `summary-after.csv`, `spike-after-console.txt` | Spike with the new scorer (way kinds on, strict bar off). Columns include pick retraced, touches, spur metres, road and park path, plus set-level spurs cut, `trimmedOutOfWindow`, and median retraced and touches | **Round 1:** park-path share first came out equal to green share almost everywhere. Cause: greenShare's 4 m edge tolerance credits pavements mapped just outside a park; on Clapham 5,000 steps #1, 20 of its 28 points of "green" are pavement. Park path now uses strict containment, pinned by a test. |
| `summary-after-no-way-kinds.csv` | The same, geometry only (`--no-way-kinds`) | Way kinds change the picks in 2 of 20 sets (below). |
| `summary-after-strict.csv`, `spike-after-strict-console.txt` | The proposed strict bar (`--strict-shape`) | 29 → 24 loops shown. |
| `clapham-common-60min-before.jpg` | Old scorer: #1 (seed 3, 64% green) carries several stubs; "Back" 18% / 16% | The stubs are what the founder sees as "folding back". |
| `clapham-common-60min-after.jpg` | New scorer, 600 m limit: seed 3's 997 m of stubs are cut, which makes it 3.46 km, 20% short, so it is dropped (detail: "4459 m before cutting spurs"). The picks are seed 0 (37% green, 1 touch) and seed 1 (24%, its 108 m stub in orange) | Looked again after the review. No stub is left in pink except #1's tail by Park Road, a 686 m dead end that is over the 600 m limit and is charged as retrace (14%). **The greenest loop in this set is now gone because its real length doesn't fit; see open question 1.** |
| `wandsworth-common-5000steps-before.jpg` | Old scorer: #1 is a street loop east of the common (35% green); #3 (seed 2) goes into the common's west part with stubs | — |
| `wandsworth-common-5000steps-after.jpg` | New scorer: the two park loops (seed 2, 47% green, 1,072 m of stubs; seed 1, 63%, 562 m) are 22% and 11% short once trimmed. The picks are the street loops (seed 0, 32%; seed 3, 29%), and the shortfall reads `shortened_by_trim` | The new shortfall reason does its job here. No pink stubs remain. |

## Review fixes (second round)

1. **Self-touches no longer blow up near the radius.** The reviewer's case:
   a pass ~8.5 m from an earlier one, with ±2 m jitter, gave 24 touches.
   Reproduced: 21–28 at 8.5 m, and 3–7 at 7 m.
   - **Hysteresis:** a touch starts within 8 m and only ends beyond 12 m.
   - **Adjacent runs merge:** two runs merge when the second picks up where
     the first left off along the earlier pass. It must also be about as
     long as the stretch it skips (≤ 1.25× + 24 m), and stay within 24 m of
     the earlier pass in between.

     A first version without the "stay within 24 m" condition wrongly merged
     the figure-8's crossing with its finish, because the two halves of the
     lower diamond have the same length. The test caught it.
   - **Cap:** the touch penalty is capped at 5 touches (`SELF_TOUCH_CAP`): at
     most −0.16.
   - **Tests:** an offset second lap at 5, 7, 8.5 and 10 m, each with ±2 m
     jitter and 5 seeds, now gives exactly 1 touch. A single mid-segment
     crossing drawn with vertices every 5, 37 or 50 m gives 1.
2. **Decision 42 wording:** see the section above. The lollipop threshold
   test documents the 120 m stem allowance.
3. **Spur limit:**
   - `SPUR_MAX_RETURN_M` = 600 m is the default, and
     `SpurOptions.maxReturnTripMeters` overrides it.
   - The `trimCandidate` comment now says what's true: dead ends longer than
     the limit stay on the loop and are charged as retrace.
   - Results: 7 of 29 picks still show a dead end over 600 m (5,964 m in
     all), and trimming took 28 candidates out of the window.
4. **Turning circles:**
   - Besides sharp vertices, the line is scanned every 5 m with headings
     taken over 30 m either side. Local reversals become tips, and around
     those the legs may be apart for up to 35 m before they must match
     (half a turning circle up to ~11 m radius).
   - Test: a 150 m cul-de-sac ending in a 9 m-radius turning circle is cut
     (357 m), at the junction.
   - A guard test: a switchback onto a parallel path 20 m away is not cut.
5. **Shortfall:**
   - `PickCounts.trimmedOutOfWindow` counts candidates that were in the
     window as the router sent them but aren't once trimmed. Their drop
     detail adds "(N m before cutting spurs)".
   - New shortfall reason `shortened_by_trim`. It replaces `none_in_window`
     when trimming is why nothing fits. Otherwise it competes like the
     others (it hid most → it's named; it comes last in tie order).
6. **Performance:** `outAndBackRatio` was removed from `measureLoop` and
   `LoopMetrics`. The spike computes it for its output only.
7. **Spike flags:** `--weights` warns on keys that aren't weights (e.g.
   `outAndBack`) and rejects non-numbers.

## Before and after (London, fixtures mode)

Both sides are measured with the new metrics:

- **Before:** the old scorer's picks, measured as they were shown.
- **After:** the new scorer's picks, measured trimmed.

"Stubs shown" counts dead ends of any length (up to 2 km in and out) left
on the line as drawn. `*` marks sets whose picks changed. Generated by
`pnpm --filter @offlead/pipeline exec tsx spikes/scoring-before-after.ts`.

| Set | Before: picks (seed) | green % | retraced % | touches | stubs shown m | road % | park path % | After: picks (seed) | green % | retraced % | touches | spurs cut m | stubs still shown m | road % | park path % |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| clapham-common-20min | – | – | – | – | – | – | – | – | – | – | – | – | – | – | – |
| clapham-common-40min \* | 3 4 | 79 41 | 18 0 | 2 1 | 711 64 | 21 57 | 56 41 | 4 | 42 | 0 | 0 | 64 | 0 | 56 | 42 |
| clapham-common-60min \* | 3 0 1 | 64 37 23 | 15 14 1 | 3 1 1 | 997 686 108 | 36 42 74 | 45 31 23 | 0 1 | 37 24 | 14 0 | 1 0 | 0 108 | 686 0 | 42 74 | 31 23 |
| clapham-common-5000steps \* | 1 5 | 29 19 | 4 4 | 3 3 | 310 233 | 63 58 | 10 12 | 2 1 5 | 38 28 18 | 2 1 2 | 1 1 1 | 675 310 233 | 0 0 0 | 58 64 58 | 31 9 12 |
| hampstead-heath-20min | – | – | – | – | – | – | – | – | – | – | – | – | – | – | – |
| hampstead-heath-40min | 1 0 | 78 59 | 8 7 | 1 2 | 140 234 | 17 39 | 75 56 | 1 0 | 80 57 | 6 4 | 0 0 | 140 234 | 0 0 | 18 42 | 76 53 |
| hampstead-heath-60min | 5 2 | 68 43 | 19 5 | 2 2 | 1402 586 | 27 54 | 67 43 | 5 2 | 68 42 | 18 0 | 1 0 | 198 586 | 1204 0 | 28 55 | 68 42 |
| hampstead-heath-5000steps | 0 4 5 | 79 46 23 | 8 3 18 | 1 2 3 | 232 346 772 | 15 52 81 | 78 45 9 | 0 4 5 | 84 47 24 | 5 0 17 | 0 0 2 | 232 346 128 | 0 0 644 | 11 51 80 | 83 46 9 |
| victoria-park-20min \* | 0 | 27 | 7 | 2 | 290 | 49 | 25 | 3 | 46 | 0 | 0 | 190 | 0 | 30 | 34 |
| victoria-park-40min \* | 1 2 3 | 59 32 47 | 12 4 16 | 1 1 3 | 700 291 754 | 31 46 30 | 51 27 29 | 1 | 60 | 12 | 1 | 52 | 648 | 30 | 52 |
| victoria-park-60min \* | 4 3 2 | 73 38 23 | 2 5 5 | 0 3 1 | 0 424 165 | 15 32 44 | 67 24 22 | 4 2 1 | 73 24 20 | 2 4 9 | 0 0 1 | 0 165 182 | 0 0 821 | 15 42 58 | 67 22 17 |
| victoria-park-5000steps \* | 3 2 4 | 75 31 28 | 5 0 6 | 1 0 1 | 140 0 0 | 5 41 46 | 64 22 28 | 3 2 5 | 78 31 30 | 4 0 6 | 0 0 0 | 140 0 256 | 0 0 0 | 1 41 43 | 66 22 30 |
| greenwich-park-20min | 3 | 41 | 5 | 2 | 216 | 0 | 25 | 3 | 42 | 0 | 0 | 216 | 0 | 0 | 23 |
| greenwich-park-40min \* | 3 0 | 28 24 | 3 10 | 2 3 | 209 646 | 0 0 | 11 21 | – | – | – | – | – | – | – | – |
| greenwich-park-60min \* | 0 3 | 85 20 | 6 5 | 2 2 | 548 595 | 0 22 | 70 11 | – | – | – | – | – | – | – | – |
| greenwich-park-5000steps | – | – | – | – | – | – | – | – | – | – | – | – | – | – | – |
| wandsworth-common-20min | – | – | – | – | – | – | – | – | – | – | – | – | – | – | – |
| wandsworth-common-40min \* | 2 5 | 31 48 | 6 21 | 0 2 | 0 805 | 68 36 | 30 44 | 5 2 | 45 31 | 20 6 | 1 0 | 164 0 | 1169 0 | 38 68 | 40 30 |
| wandsworth-common-60min \* | 5 4 2 | 35 34 29 | 1 2 4 | 1 2 2 | 92 240 457 | 52 65 37 | 34 33 20 | 5 2 1 | 34 29 34 | 0 0 12 | 0 0 1 | 92 457 0 | 0 0 792 | 53 37 54 | 32 20 33 |
| wandsworth-common-5000steps \* | 0 3 2 | 35 29 40 | 2 0 17 | 1 0 3 | 192 0 1072 | 49 71 58 | 26 28 38 | 0 3 | 32 29 | 0 0 | 0 0 | 192 0 | 0 0 | 52 71 | 22 28 |

| Summary (all picks) | Before (old scorer) | After (default) | After, strict bar on (proposed) |
| --- | --- | --- | --- |
| Loops shown (of 60 max) | 37 | 29 | 24 |
| Median green share | 37% | 37% | 42% |
| Median park-path share | 30% | 31% | 33% |
| Median road share | 41% | 43% | 42% |
| Median retraced (any direction) | 5% | 2% | 3% |
| Picks retraced ≥ 15% | 7 | 3 | 2 |
| Picks with > 1 self-touch | 21 | 1 | 0 |
| Picks with > 2 self-touches | 8 | 0 | 0 |
| Picks with spurs cut | – | 23 (5,359 m) | 20 (4,814 m) |
| **Picks still showing a dead end** (any length) | **32 (14,658 m)** | **7 (5,964 m)**, each over 600 m | **6 (5,320 m)** |
| Picks over 60% road | 6 | 5 | 0 |
| **Candidates in the window as sent, short once trimmed** | – | **28 of 120** | 28 of 120 |
| Sets with ≥ 3 loops in the ±10% window | 17 / 20 | **14 / 20** | 14 / 20 |

**What it shows:**

- **Stubs are mostly gone.** 32 of 37 old picks showed a dead end; 7 of 29
  new picks do, and only ones over 600 m in and out. Touching the loop more
  than once falls from 21 picks to 1: almost all of those touches were stubs.
- **The cost is length.** Stubs padded the router's distances. Trimming
  takes 28 of 120 candidates out of the ±10% window, often the greenest
  ones:
  - Clapham 60 min seed 3: 70% green, 997 m of stubs, 20% short.
  - Clapham 40 min seed 3: 79% green, 711 m of stubs.
  - Wandsworth 5,000 steps seeds 2 and 1: 47% and 63% green.

  So the median green share of picks is no better than before (37%), and
  only 14 of 20 sets have ≥ 3 loops in the window, below Checkpoint A's
  15/20 criterion. At the earlier 400 m limit it was 33 shown, 41% median
  green and 16/20.
- **Way kinds re-rank towards park paths** in 2 of 20 sets (compared with
  `--no-way-kinds`):
  - Wandsworth 40 min: seed 5 (40% park path, 38% road) now beats seed 2
    (30%, 68%).
  - Wandsworth 60 min: seed 1 (33% park path) replaces seed 4.
- **The strict bar** would hide 5 more loops, all over 60% road.

## Benchmark

`benchmark.txt`, on an Apple M5 Max with Node 22.23 (V8), 30 runs after
warm-up. Inputs: 8 loops of 10.0–10.7 km with 460–600 vertices (ORS
density), way kinds, and 1,354 green polygons around Clapham Common.

| Step | Median | p95 |
| --- | --- | --- |
| **Whole thing**: prepare polygons + `scoreCandidates` + `pickBest` | **19.8 ms** | **23.3 ms** |
| `trimSpurs` (vertex tips + turning-circle scan, 600 m limit) | 9.0 ms | 9.3 ms |
| `loopShape` (with hysteresis) | 3.5 ms | 3.8 ms |
| `wayKindShares` | 1.2 ms | 1.4 ms |
| `greenShare` | 1.7 ms | 1.9 ms |
| Polygon prepare / `pickBest` | 1.6 / 2.0 ms | 4.6 / 2.6 ms |
| `outAndBackRatio` (spike output only, not in the total) | 4.4 ms | 5.8 ms |

- **Change since round 1:** the round-1 total was 17.3 ms; trimming
  tripled, and dropping `outAndBackRatio` paid for most of it.
- **A15 estimate:** the A15's single-core JavaScript is roughly 6–8× slower
  than an M5 Max. That puts it at ~120–160 ms median (p95 ~190 ms), within
  the 300 ms budget for 8 loops. This is an estimate, not a phone
  measurement.
- **Scaling:** `loopShape` is linear (grid lookups). A core test runs a
  20 km, 2,000-vertex loop well inside 200 ms.
- **Headroom:** if needed, the cheapest saving is the spur leg expansion
  step (2 m).

## Weights (`SCORE_WEIGHTS`)

| Term | Input | Weight | Why |
| --- | --- | --- | --- |
| green | share in allowlisted green (4 m edge tolerance), 0–1 | +1.0 | Unchanged; the unit everything else is priced in. |
| **parkPath** | share on paths strictly inside green (needs `wayKinds`) | **+0.6** | On top of green, a park path is worth 1.6 per unit and a pavement along the park's edge 1.0 less the road penalty. In the test, the same 40% green through the park vs round it on pavements differs by > 0.3. Kept below green so a much greener loop can still win. |
| **road** | share on roads (needs `wayKinds`) | **−0.4** | An all-road loop costs 40 points of green. With park path, it's the "roads over park paths" lever. 0 for everyone without way kinds, so ranking stays geometry-only then. |
| **retraced** | any-direction retrace after trimming, stem ≤ 120 m free, r (0–0.5) | **−0.8**, plus **−1.5** above 0.15 | The T4 out-and-back slopes, unchanged. Spurs no longer count because they're cut, so the strongest effect of the founder's "folding back" is the trimming, not the slope. |
| **selfTouch** | self-touches beyond the first, at most 5 counted | **−0.04** each, at most −0.16 | One crossing is fine (a figure of eight, or a junction walked twice). After that, each touch costs 4 points of green. Small because `retraced` already charges for length; capped so a measurement artefact can't dominate. |
| variety, closeness, offLead, pins | unchanged | 0.3, 0.05, 0.3, 0.02 | — |

## Quality bar

- **Approved (decision 42):**
  - hide loops with `retraced` ≥ 25% or green < 15%;
  - drop reason `below_quality_bar`;
  - see the two behaviour changes above.
- **Proposed (`PickOptions.strictShape`, default false):** also hide loops
  with:
  - more than 2 self-touches (`messy_shape`);
  - over 60% road (`mostly_roads`), only when way kinds are present.

  The approved bar is checked first. `counts` gains `messyShape`,
  `mostlyRoads` and `trimmedOutOfWindow`. The shortfall names whichever hid
  most; ties go to `below_quality_bar`, then `messy_shape`, `mostly_roads`,
  `too_similar`, `shortened_by_trim`. **The founder decides whether to turn
  the strict bar on.**

## Definitions (for review)

- **Retraced:** the line is resampled every 10 m. A piece counts when its
  midpoint is within 8 m of any part walked ≥ 60 m earlier along the line,
  in any direction. Only the later pass counts, so a pure out-and-back is
  ≈ 0.5. Earlier pieces join a 12 m grid once they're 60 m behind, so every
  lookup is a 3 × 3 cell scan.
- **Stem:** walking back from the finish, how far the line stays within 8 m
  of the corresponding stretch of its start. Up to 120 m of it isn't
  counted as retraced. It's reported as `stemMeters`.
- **Self-touches:**
  - A touch is a run of pieces that starts within 8 m of the earlier pass
    and continues while within 12 m. Gaps under 20 m join.
  - Runs merge when they continue along the earlier pass (see review fix 1).
  - Touches in the home zone don't count. The home zone is the first and
    last 120 m, or the stem if longer.
  - A whole retraced street is one touch.
- **Spur:**
  - It starts from a vertex turning more than 135° (headings over 10 m), or
    from a reversal spread over a turn (headings over 30 m, scanned every
    5 m; a 35 m grace zone round the tip).
  - Both legs are expanded while each stays within 8 m of the other.
  - The cut is at the junction: matching runs about 8 m past it, so the cut
    backs off by that much and pairs with the nearest point on the other leg.
  - Kept only if it is 15 m deep or more and at most 600 m in and out, ends
    in a real dead end, and the join is ≤ 16 m.
  - A spur reaching the line's start is cut there, and the door is kept.
  - A whole-walk out-and-back isn't a spur.
  - It repeats up to 4 rounds, for a spur off a spur.

## How to rerun

```sh
pnpm --filter @offlead/pipeline exec tsx spikes/loop-quality.ts --fixtures [--strict-shape] [--no-way-kinds] [--out spike-after]
pnpm --filter @offlead/pipeline exec tsx spikes/scoring-before-after.ts [--before spike-before] [--strict-shape]
pnpm --filter @offlead/pipeline exec tsx spikes/scoring-bench.ts
pnpm --filter @offlead/pipeline exec tsx spikes/screenshot.ts clapham-common-60min wandsworth-common-5000steps \
  --out ../docs/evidence/SCORING --query dir=spike-after --suffix=-after   # port 5177 (slot 4)
```

## Open questions for the founder and Orchestrator

1. **Trimming costs loops.** At 600 m, 28 of 120 candidates fall out of the
   window once their stubs are cut, often the greenest ones. Sets with ≥ 3
   loops drop to 14/20, under Checkpoint A's 15/20.
   - The scorer can't fix this honestly: the stubs were padding.
   - It needs the router to stop producing stubs (the path-router work), or
     the Worker to over-request and re-ask when trimmed loops fall short,
     with the ORS calibration refitted on trimmed distances.
   - `shortened_by_trim` tells the UI when this is why loops are missing.
2. **Turn on the strict bar?** It shows 24 instead of 29 loops and hides
   every pick over 60% road.
3. **Green's 4 m edge tolerance (T4)** also credits pavements beside a park.
   Park path no longer does. Green share itself still does (Clapham 5,000
   steps #1: 28% green, 9% strictly inside); it may be worth revisiting.
4. **Fixtures mode only:** no live ORS run here (no servers, no key in the
   worktree). The Worker must map ORS waytype into `wayKinds` for the
   path/road terms to act. Without it, scoring is geometry-only.
