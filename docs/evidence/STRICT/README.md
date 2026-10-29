# STRICT · The strict loop-shape bar is on, at 50% road (decision 57)

**What changed**

- `packages/core/src/scoring.ts`:
  - `QualityBarOptions.strictShape` is now **on by default** (`strictShape: false` turns it off).
  - `STRICT_MAX_ROAD_SHARE` goes from 0.6 to **0.5**.
  - `STRICT_MAX_SELF_TOUCHES` stays at 2. The two limits are one switch, so
    "strict shape" also hides loops that touch themselves more than twice
    (`messy_shape`).
- **Comparison:** `road > 0.5`, so a loop at **exactly 50% road is kept** and
  one at 50.1% is hidden. A loop with no way kinds is never "mostly roads".
  Pinned in `scoring.test.ts` (`hides loops over 50% road … keeps exactly 50%`).
- **Call sites:** the only real one is `rankLoops` in `apps/web` (the Worker
  never calls `pickBest`). It passes no option, so it gets the default.
  `rankLoops.shape.test.ts` checks that a mostly-road loop is hidden through
  the real path, and fails with the default flipped back.
- I kept the option instead of removing it: the spikes need "off" to measure
  what the bar hides. `loop-quality.ts` and `scoring-before-after.ts` swap
  `--strict-shape` for `--no-strict-shape`.
- Tests that relied on all-road loops passing: two in `scoring.test.ts`
  (`a loop with a detour scores as well as…`, `a spur no longer pushes a loop
  out of the window`). They test the ±10% window on all-road fixture streets,
  so they pass `strictShape: false` and say why. Web and Worker tests needed no
  change.

## Measurement

Fixtures mode (`loop-quality.ts --fixtures`): 5 London parks × 4 goals = 20
sets of 6 synthetic candidates, routed on the tiles' own streets and paths,
offline from the tile cache. Way kinds on. London starts only
(`pipeline/spikes/starts.json`); no private location data. The "lenient" run
is `--no-strict-shape` on the same code, so it is what `main` did before. The
candidate sets are identical in all three runs (checked column by column).

| | Lenient (before) | Strict, 60% (old proposal) | Strict, 50% (now) |
| --- | --- | --- | --- |
| Loops shown, of 20 sets | 29 | 24 | **16** |
| Sets with 3 loops | 4 | 3 | **1** |
| Sets with 1 or 2 loops | 10 | 11 | 10 |
| Sets with 0 loops | 6 | 6 | **9** |
| In-window loops hidden as `mostly_roads` | 0 | 7 | **15** |
| Hidden as `messy_shape` | 0 | 0 | 0 |

120 candidates, 71 of them in the ±10% window. The 60% run reproduces the
earlier spike (29 → 24). `messy_shape` never fires on these fixtures, so the
self-touch half of the switch changes nothing here.

Per area (4 goals each; before → 60% → 50%):

| Area | Loops shown | Sets with 3 loops | Sets with 0 loops | Hidden for road at 50% |
| --- | --- | --- | --- | --- |
| Clapham Common | 5 → 3 → 1 | 0 → 0 → 0 | 1 → 1 → 3 | 4 |
| Hampstead Heath | 7 → 6 → 4 | 1 → 0 → 0 | 1 → 1 → 1 | 3 |
| Victoria Park | 9 → 9 → 8 | 2 → 2 → 1 | 0 → 0 → 0 | 1 |
| Greenwich Park | 1 → 1 → 1 | 0 → 0 → 0 | 3 → 3 → 3 | 0 |
| Wandsworth Common | 7 → 5 → 2 | 1 → 1 → 0 | 1 → 1 → 2 | 7 |

"Hidden" counts in-window loops that cleared the green and out-and-back bar,
so some would not have made the top 3 anyway. The change in loops shown is the
real effect: 29 → 16 (13 fewer from 15 hidden, because hiding a loop can let a
near-duplicate of it through).

Per set, loops shown (before / 60% / 50%), for 20 min, 40 min, 60 min and
5,000 steps: Clapham 0/0/0, 1/1/0, 2/1/1, 2/1/0; Hampstead 0/0/0, 2/2/2,
2/2/1, 3/2/1; Victoria 2/2/2, 1/1/1, 3/3/2, 3/3/3; Greenwich 1/1/1, 0/0/0,
0/0/0, 0/0/0; Wandsworth 0/0/0, 2/1/1, 3/3/1, 2/1/0. Full rows:
`summary-lenient.csv`, `summary-strict-60.csv`, `summary-strict-50.csv`.

## Findings

- **Fewer than 3 loops: almost everywhere.** With the bar at 50%, 19 of 20
  fixture sets show fewer than 3 (16 before), and only Victoria Park at 5,000
  steps still shows 3. Wandsworth Common 60 min goes from 3 to 1 and
  Hampstead Heath 5,000 steps from 3 to 1. Clapham 40 min and 5,000 steps (1
  and 2) and Wandsworth 5,000 steps (2) go to 0. The app already handles 1–2
  (`partial`) and 0 (`none`).
- The cost sits in the road-heavy suburban areas (Wandsworth, Clapham), as the
  earlier note in `tasks/plan.md` predicted. The loops that remain are better:
  the median road share of shown loops falls from 0.42 to 0.30, and the median
  park-path share rises from 0.32 to 0.47.
- Caveat: these are 6 synthetic candidates per set, routed on OpenMapTiles
  streets, not live router output. The real Worker asks for more candidates (it
  oversamples GraphHopper) and the routers weight paths differently, so real
  counts will differ. I did not measure that: it needs the live Worker and the
  owner's real starts, and none of that goes in tracked files. Re-run
  `loop-quality.ts` in live mode before treating the 16 as a prediction.
- The web fake loops (`fixtures.ts`) are generated curves with no way kinds, so
  they are never "mostly roads" and the e2e tests are unaffected.

## Reproduce

```
pnpm --filter @offlead/pipeline exec tsx spikes/loop-quality.ts --fixtures --no-strict-shape --out lenient
pnpm --filter @offlead/pipeline exec tsx spikes/loop-quality.ts --fixtures --out strict50
```

(The 60% column is the same command with `STRICT_MAX_ROAD_SHARE` set to 0.6.)
`--out` writes to the ignored `pipeline/out/`, which must hold the tile cache.
