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
    self-touches, with the shared stem from the door measured separately.
  - `findSpurs` / `trimSpurs`: detect and cut dead-end spurs.
  - `wayKindShares`: road, path and park-path shares from the optional
    `wayKinds`.
- `scoring.ts`:
  - `trimCandidate` cuts spurs and recomputes the distance, duration and
    way kinds. `measureLoop` and `scoreCandidates` trim before measuring,
    and `ScoredLoop.candidate` is the trimmed loop, so the UI never shows a
    stub. `ScoredLoop.original` keeps what the router sent.
  - New terms: park path, road, retraced (replaces out-and-back in the
    penalty) and self-touches.
  - The quality bar uses `retraced`. The proposed `strictShape` bar is behind
    a flag.
- Spike:
  - `loop-quality.ts` prints and writes the new metrics to CSV. It gains
    `--strict-shape` and `--no-way-kinds`.
  - The fixtures generator (`synthetic-loops.ts`) now reports way kinds:
    `path` for OpenMapTiles `path`/`track`, `road` for the rest, like the
    Worker's ORS waytype mapping.
  - `render.html` shows the new columns and draws cut spurs in orange.
  - New scripts: `scoring-before-after.ts` and `scoring-bench.ts`.

All runs are **fixtures mode** (London starts, synthetic candidates routed
on the tiles' own streets and paths, offline from the tile cache). No home
area data was used. "Before" is the same command run on `50406c4` (the
commit before this change), in this worktree, before any edits.

## Files

| File                                           | Shows                                                                                                                                                   | Review notes / what I fixed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test-output.txt`                              | Verbose Vitest: `shape`, `scoring` and `geometry` (97 tests), plus the spike tests (3)                                                                  | Writing the remap test found a real bug: when a spur's exit coincided with its entry, the junction kept the spur's way kind. Fixed in `cutLine`. Three of my own expectations were wrong (way-kind lengths miscounted; two "touches" on one street are one continuous retrace), and I corrected them. A nested-spur case showed that a cut whose two ends are far apart leaves a long straight join. Such cuts are now rejected (join > 2r) and the next round handles them.                                                        |
| `benchmark.txt`                                | 8 loops of 10.0–10.7 km (460–600 vertices) against 1,354 real green polygons: prepare + score + pick, 30 runs                                          | See [Benchmark](#benchmark).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `summary-before.csv`                           | Spike summary with the old scorer                                                                                                                       | The "before" side of the table below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `summary-after.csv`, `spike-after-console.txt` | Spike with the new scorer (way kinds on, strict bar off). New columns: pick retraced, touches, spur metres, road, park path; set-level spurs cut, median retraced and touches | The first run showed park-path share equal to green share almost everywhere. Cause: greenShare's 4 m edge tolerance credits pavements mapped just outside a park. On Clapham 5,000 steps #1, 20 of its 28 points of "green" are pavement. Park path now uses strict containment ("midpoint inside green", as briefed), pinned by a test.                                                                                                                                                                                            |
| `summary-after-no-way-kinds.csv`               | The same, geometry only (`--no-way-kinds`), to separate the way-kind effect                                                                           | Way kinds change the picks in 4 of 20 sets (below).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `summary-after-strict.csv`, `spike-after-strict-console.txt` | The proposed strict bar (`--strict-shape`)                                                                                                | 33 → 27 loops shown (below).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `clapham-common-60min-before.jpg`              | Old scorer: #1 (seed 3) carries two stubs, one west near the A3220 and one south-west off Broomwood Road; "Back" 18% / 16%                              | The stubs are what the founder sees as "folding back".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `clapham-common-60min-after.jpg`               | Same picks. #1's two stubs are cut (orange, 567 m) and it now reads 3.89 km, −10%, 9% retraced, 1 touch, 51% park path                                 | I checked the stubs still drawn in pink. #1's dead end inside the common is a 430 m return trip, and #2's tail by Park Road is 686 m. Both are over the ~400 m spur limit, so they're scored as retrace, not cut. See the open questions.                                                                                                                                                                                                                                                                                           |
| `wandsworth-common-5000steps-before.jpg`       | Old scorer: #1 is a street loop east of the common (35% green); #3 (seed 2) goes into the common's west part with a dead end at the station             | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `wandsworth-common-5000steps-after.jpg`        | New #1 is seed 2 through the west part of the common: 41% green, 39% park path, its 2 spurs cut (584 m, orange). The old #1 is #2 (192 m cut)          | It's a re-rank by park path, with the stubs gone. One tail remains on #1 (south-west, towards the A214): a 488 m return trip, so it's scored, not cut.                                                                                                                                                                                                                                                                                                                                                                             |

## Before and after (London, fixtures mode)

Both sides are measured with the new metrics:

- **Before:** the old scorer's picks, measured as they were shown (stubs
  included).
- **After:** the new scorer's picks, measured trimmed.

`*` marks sets whose picks changed. Generated by
`pnpm --filter @offlead/pipeline exec tsx spikes/scoring-before-after.ts`.

| Set | Before: picks (seed) | green % | retraced % | touches | stubs m | road % | park path % | After: picks (seed) | green % | retraced % | touches | spurs cut m | road % | park path % |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| clapham-common-20min | – | – | – | – | – | – | – | – | – | – | – | – | – | – |
| clapham-common-40min | 3 4 | 79 41 | 18 0 | 2 1 | 163 64 | 21 57 | 56 41 | 3 4 | 79 42 | 14 0 | 1 0 | 163 64 | 21 56 | 57 42 |
| clapham-common-60min | 3 0 1 | 64 37 23 | 15 14 1 | 3 1 1 | 567 0 108 | 36 42 74 | 45 31 23 | 3 0 1 | 70 37 24 | 9 14 0 | 1 1 0 | 567 0 108 | 30 42 74 | 51 31 23 |
| clapham-common-5000steps \* | 1 5 | 29 19 | 4 4 | 3 3 | 310 233 | 63 58 | 10 12 | 2 1 5 | 33 28 18 | 8 1 2 | 3 1 1 | 165 310 233 | 64 64 58 | 27 9 12 |
| hampstead-heath-20min | – | – | – | – | – | – | – | – | – | – | – | – | – | – |
| hampstead-heath-40min | 1 0 | 78 59 | 8 7 | 1 2 | 68 234 | 17 39 | 75 56 | 1 0 | 80 57 | 7 4 | 1 0 | 68 234 | 17 42 | 76 53 |
| hampstead-heath-60min | 5 2 | 68 43 | 19 5 | 2 2 | 198 586 | 27 54 | 67 43 | 5 2 | 68 42 | 18 0 | 1 0 | 198 586 | 28 55 | 68 42 |
| hampstead-heath-5000steps | 0 4 5 | 79 46 23 | 8 3 18 | 1 2 3 | 232 346 128 | 15 52 81 | 78 45 9 | 0 4 5 | 84 47 24 | 5 0 17 | 0 0 2 | 232 346 128 | 11 51 80 | 83 46 9 |
| victoria-park-20min \* | 0 | 27 | 7 | 2 | 290 | 49 | 25 | 3 | 46 | 0 | 0 | 190 | 30 | 34 |
| victoria-park-40min \* | 1 2 3 | 59 32 47 | 12 4 16 | 1 2 3 | 52 291 754 | 31 46 30 | 51 27 29 | 1 | 60 | 12 | 1 | 52 | 30 | 52 |
| victoria-park-60min \* | 4 3 2 | 73 38 23 | 2 5 5 | 0 3 1 | 0 424 165 | 15 32 44 | 67 24 22 | 4 2 1 | 73 24 20 | 2 4 9 | 0 0 1 | 0 165 182 | 15 42 58 | 67 22 17 |
| victoria-park-5000steps \* | 3 2 4 | 75 31 28 | 5 0 6 | 1 0 1 | 140 0 0 | 5 41 46 | 64 22 28 | 3 2 5 | 78 31 30 | 4 0 6 | 0 0 0 | 140 0 256 | 1 41 43 | 66 22 30 |
| greenwich-park-20min | 3 | 41 | 5 | 2 | 216 | 0 | 25 | 3 | 42 | 0 | 0 | 216 | 0 | 23 |
| greenwich-park-40min \* | 3 0 | 28 24 | 3 10 | 2 3 | 209 646 | 0 0 | 11 21 | – | – | – | – | – | – | – |
| greenwich-park-60min \* | 0 3 | 85 20 | 6 5 | 2 3 | 0 595 | 0 22 | 70 11 | 0 | 85 | 6 | 2 | 0 | 0 | 70 |
| greenwich-park-5000steps | – | – | – | – | – | – | – | – | – | – | – | – | – | – |
| wandsworth-common-20min | – | – | – | – | – | – | – | – | – | – | – | – | – | – |
| wandsworth-common-40min \* | 2 5 | 31 48 | 6 21 | 0 2 | 0 164 | 68 36 | 30 44 | 5 2 | 45 31 | 20 6 | 1 0 | 164 0 | 38 68 | 40 30 |
| wandsworth-common-60min \* | 5 4 2 | 35 34 29 | 1 2 4 | 1 2 2 | 92 240 457 | 52 65 37 | 34 33 20 | 5 2 1 | 34 29 34 | 0 0 12 | 0 0 1 | 92 457 0 | 53 37 54 | 32 20 33 |
| wandsworth-common-5000steps \* | 0 3 2 | 35 29 40 | 2 0 17 | 1 0 3 | 192 0 584 | 49 71 58 | 26 28 38 | 2 0 3 | 41 32 29 | 12 0 0 | 1 0 0 | 584 192 0 | 56 52 71 | 39 22 28 |

| Summary (all picks)                  | Before (old scorer) | After (default) | After, strict bar on (proposed) |
| ------------------------------------ | ------------------- | --------------- | ------------------------------- |
| Loops shown (of 60 max)              | 37                  | 33              | 27                              |
| Median green share                   | 37%                 | 41%             | 42%                             |
| Median park-path share               | 30%                 | 33%             | 40%                             |
| Median road share                    | 41%                 | 42%             | 41%                             |
| Median retraced (any direction)      | 5%                  | 4%              | 4%                              |
| Picks retraced ≥ 15%                 | 7                   | 3               | 2                               |
| Picks with > 1 self-touch            | 22                  | 3               | 1                               |
| Picks with > 2 self-touches          | 9                   | 1               | 0                               |
| Picks shown with a spur (dead end ≤ ~400 m in and out) | 30 (8,748 m) | 0 (26 had one cut, 6,092 m) | 0 (22 cut, 5,381 m) |
| Picks over 60% road                  | 6                   | 6               | 0                               |
| Sets with ≥ 3 loops in the ±10% window | 17 / 20           | 16 / 20         | 16 / 20                         |

**What it shows:**

- **Folds and crossings mostly came from spurs.** 22 of 37 old picks touched
  themselves more than once, and almost all of that was a stub (in and back
  out the same way). Cutting stubs leaves 3 such picks out of 33.
- **Way kinds re-rank towards park paths.** Comparing with
  `--no-way-kinds`, the picks change in 4 of 20 sets, all towards more park
  path or less road:
  - Wandsworth 40 min: seed 5 (40% park path, 38% road) now beats seed 2
    (30%, 68%).
  - Wandsworth 5,000 steps: seed 2 (39% park path) moves to #1.
  - Wandsworth 60 min: seed 1 (33% park path) replaces seed 4.
  - Clapham 5,000 steps: seed 2 (27% park path) goes above seed 1 (9%).
- **Fewer loops fit the window, honestly.** Stubs padded the old lengths.
  Victoria 40 min's old #3 carried 754 m of dead ends and is really 25%
  short; Greenwich 40 min's two old picks are 29% and 10.5% short once
  trimmed. So 37 → 33 shown, and 17 → 16 sets have ≥ 3 loops in the window.
- **The strict bar** would hide 6 more loops: 5 over 60% road and 1 with 3
  self-touches (Clapham 5,000 steps #1).

## Benchmark

`benchmark.txt`, on an Apple M5 Max with Node 22.23 (V8), 30 runs after
warm-up. Inputs: 8 loops of 10.0–10.7 km with 460–600 vertices (ORS
density), way kinds, and 1,354 green polygons around Clapham Common.

| Step                                              | Median  | p95     |
| ------------------------------------------------- | ------- | ------- |
| **Whole thing**: prepare polygons + `scoreCandidates` + `pickBest` | **17.3 ms** | **20.3 ms** |
| `trimSpurs` (new)                                 | 3.1 ms  | 3.3 ms  |
| `loopShape` (new)                                 | 3.3 ms  | 3.4 ms  |
| `wayKindShares` (new)                             | 1.1 ms  | 1.3 ms  |
| `greenShare`                                      | 1.6 ms  | 1.8 ms  |
| `outAndBackRatio` (kept for continuity)           | 4.2 ms  | 4.5 ms  |
| Polygon prepare / `pickBest`                      | 1.4 / 1.8 ms | 4.0 / 2.0 ms |

- **New cost:** the new work adds ~7.5 ms of the 17.3 ms.
- **A15 estimate:** the A15's single-core JavaScript is roughly 6–8× slower
  than an M5 Max. That puts it at ~105–140 ms median (p95 ~160 ms), within
  the 300 ms budget for 8 loops. This is an estimate, not a phone
  measurement.
- **Scaling:** `loopShape` is linear (grid lookups). A core test runs a
  20 km, 2,000-vertex loop well inside 200 ms.
- **Spare headroom:** if needed, dropping the unscored `outAndBackRatio`
  saves the single most expensive step.

## Weights (`SCORE_WEIGHTS`)

| Term | Input | Weight | Why |
| --- | --- | --- | --- |
| green | share in allowlisted green (4 m edge tolerance), 0–1 | +1.0 | Unchanged; the unit everything else is priced in. |
| **parkPath** | share on paths strictly inside green (needs `wayKinds`) | **+0.6** | On top of green, a park path is worth 1.6 per unit and a pavement along the park's edge 1.0 less the road penalty. In the test, the same 40% green through the park vs round it on pavements differs by > 0.3. Kept below green so a much greener loop can still win. |
| **road** | share on roads (needs `wayKinds`) | **−0.4** | An all-road loop costs 40 points of green. With park path, it's the "roads over park paths" lever. 0 for everyone without way kinds, so ranking stays geometry-only then. |
| **retraced** | any-direction retrace after trimming, stem ≤ 120 m free, r (0–0.5) | **−0.8**, plus **−1.5** above 0.15 | The T4 out-and-back slopes, unchanged. The new measure reads ~0.1 lower on a lollipop (the stem allowance), and spurs no longer count because they're cut. So I didn't steepen it: the strongest effect of the founder's "folding back" is now the trimming, not the slope. |
| **selfTouch** | self-touches beyond the first | **−0.04** each | One crossing is fine (a figure of eight, or a junction walked twice). After that, each touch costs 4 points of green. Small because `retraced` already charges for length. After trimming only 3 of 33 picks have > 1 touch, so this mostly breaks ties. |
| variety, closeness, offLead, pins | unchanged | 0.3, 0.05, 0.3, 0.02 | — |

## Quality bar

- **Approved (decision 42), unchanged in intent:**
  - hide loops with `retraced` ≥ 25% or green < 15%;
  - `retraced` is now the any-direction measure;
  - drop reason `below_quality_bar`.
- **Proposed (`PickOptions.strictShape`, default false):** also hide loops
  with:
  - more than 2 self-touches (`messy_shape`);
  - over 60% road (`mostly_roads`), only when way kinds are present.

  The approved bar is checked first. `counts` gains `messyShape` and
  `mostlyRoads`. The shortfall names whichever hid most; ties go to the
  approved bar, then `messy_shape`, `mostly_roads`, `too_similar`. **The
  founder decides whether to turn it on.**

## Definitions (for review)

- **Retraced:** the line is resampled every 10 m. A piece counts when its
  midpoint is within 8 m of any part walked ≥ 60 m earlier along the line,
  in any direction. Only the later pass counts, so a pure out-and-back is
  ≈ 0.5. Earlier pieces join a 10 m grid once they're 60 m behind, so every
  lookup is a 3 × 3 cell scan.
- **Stem:** walking back from the finish, how far the line stays within 8 m
  of the corresponding stretch of its start. Up to 120 m of it isn't
  counted as retraced. It's reported as `stemMeters`.
- **Self-touches:** runs of retraced pieces (gaps under 20 m join) outside
  the home zone. The home zone is the first and last 120 m, or the stem if
  longer. A whole retraced street is one touch.
- **Spur:**
  - It starts from a turn sharper than 135°. Both legs are expanded while
    each stays within 8 m of the other.
  - The cut is at the junction: matching runs about 8 m past it, so the cut
    backs off by that much and pairs with the nearest point on the other leg.
  - Kept only if it is 15 m–~400 m deep and back, ends in a real dead end,
    and the join is ≤ 16 m.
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

1. **Turn on the strict bar?** It shows 27 instead of 33 loops in fixtures
   mode, and hides every pick over 60% road.
2. **Spur limit:** 12 of 33 picks still contain a dead end with a 430–1,200 m
   return trip. Those are scored as retrace, not cut. Raising the limit to
   600 m would cut 15 more across all candidates, but at that length the
   detour may be deliberate (to the pond and back), so I kept the briefed
   ~400 m.
3. **ORS calibration:** `target ÷ (1.025 + 0.54/km)` was fitted to untrimmed
   ORS distances. Trimming makes loops shorter (fixtures: 168 spurs in 120
   candidates, median 141 m). Refit it on trimmed distances in the next live
   run.
4. **Green's 4 m edge tolerance (T4)** also credits pavements beside a park.
   Park path no longer does. Green share itself still does (Clapham 5,000
   steps #1: 28% green, 9% strictly inside); it may be worth revisiting.
5. **Fixtures mode only:** no live ORS run here (no servers, no key in the
   worktree). The Worker must map ORS waytype into `wayKinds` for the
   path/road terms to act. Without it, scoring is geometry-only.
