# T04 · Loop scoring in core, plus the quality spike

All runs below are **fixtures mode** (synthetic candidates routed on the
tiles' own road and path network), because the founder's ORS key doesn't
exist yet. The real 20-set run against the Worker happens after merge.

| File | Shows | Review notes / what I fixed |
| --- | --- | --- |
| `test-output.txt` | Verbose Vitest output: 65 core tests (geometry, scoring, tiles, goal) and 2 pipeline tests | All pass. The geometry tests include a brute-force cross-check (0.5 m sampling) on random lines over a concave park with holes, and on real Clapham and Hampstead tiles. |
| `summary.csv` | One row per set (5 starts × 20/40/60 min and 5,000 steps): candidates, number in window, median green share (all / in window / picks / dropped), pick seeds, green, out-and-back and distance, shortfall | Final weights. 17 of 20 sets have ≥ 3 loops in the window, but that number comes from the synthetic generator (it rescales its circle once), **not** from ORS; the live run measures that. |
| `summary-before-tuning.csv` | The same run with the first weights (linear out-and-back penalty of 0.8) | Kept so the effect of the tuning below can be diffed: 4 of 20 sets changed. |
| `hampstead-heath-40min.jpg` | Picks #1 (78% green) and #2 (59%) go onto the Heath; the three grey rejects stay on the streets to the south (0–3%) | Good. #3 (12%) is the best of the street loops. |
| `clapham-common-60min.jpg` | All three picks cross Clapham Common (48%, 23%, 31%); rejects head north into streets (0%) | Good. |
| `greenwich-park-40min.jpg` | Picks: the riverside and Old Royal Naval College lawns (69%), the west edge of the park (40%), a loop via Deptford Creek (16%) | After tuning. The synthetic router never enters Greenwich Park proper (walled, few gates on the graph); that's the generator, not the scorer. |
| `greenwich-park-40min-before-tuning.jpg` | The same set with the first weights: #3 was a 39%-green loop that retraced 30% of itself (out to the riverside and back the same way) | **Fixed by the out-and-back excess slope.** Also shows the old overlay with its tile-seam lines. |
| `victoria-park-5000steps.jpg` | #1 loops through the east of Victoria Park (64%); seed 0 (55%) is dropped as a near-duplicate of #1 (shares 68%); #2 and #3 are street loops (22%, 28%) | The duplicate rule works as designed, at the cost of a greener second pick. Worth the founder's eye. |
| `wandsworth-common-5000steps.jpg` | Two picks reach Clapham Common (28%, 26%) and #3 loops through Wandsworth Common (38%, 19% retraced) | After tuning. |
| `wandsworth-common-5000steps-before-tuning.jpg` | With the first weights #2 was seed 1: 50% green but 32% retraced, a walk to the common and back the same way | **Fixed:** with the excess slope it scores 0.02 and drops out. |

## Do the picks favour parks?

Yes. Across the 20 sets, the picks' median green share beats the dropped
candidates' in 14 sets and ties (both 0) in 2. The median over all picks is
**0.28** against **0.23** for all 120 candidates. Every rendered set shows the
picks running through the parks while the rejects stay on the streets.

The 4 sets where the dropped loops are greener:

- `victoria-park-20min`: the greener loops are outside the window (only 1 of
  6 is in it).
- `victoria-park-5000steps`: the second-greenest loop is a near-duplicate of #1.
- `victoria-park-40min` and `wandsworth-common-5000steps`: the greener loops
  were heavy out-and-backs (22% and 32% retraced), demoted on purpose.

## What I changed after looking at the renders

1. **Scoring: steeper out-and-back penalty above 15%.** With a linear 0.8, two
   picks retraced ~30% of their length, which is "walk to the nearest park and
   back the same way". That's the walk the product promises to beat (SPEC F3).
   - Added `outAndBackExcess: 1.5` above `OUT_AND_BACK_SOFT_LIMIT = 0.15`, so
     r = 0.1 costs 0.08 but r = 0.3 costs 0.47.
   - In sets with more than 3 loops in the window, the worst pick
     out-and-back fell from 0.32 to 0.22.
   - Where there's no choice, high values remain. `hampstead-heath-20min` has
     only 2 loops in the window, at 0.34 and 0.35, and both are shown. The
     penalty ranks loops; it doesn't drop them.
   - Cost: median pick green fell from 0.31 to 0.28. In `victoria-park-40min`,
     a 36%-green lollipop gave way to a 13%-green proper loop.
2. **Viewer:**
   - The scored-green overlay was translucent with outlines. It drew dark seams
     where tiles overlap, plus straight lines along the tile clip edges. It's
     now opaque, outline-free and sits under the basemap's water and roads.
   - Added a legend entry for the start, and the weights line shows the
     excess slope.
3. **Synthetic generator** (fixtures mode only):
   - The first graph left 32% of nodes disconnected. z14 simplification drops
     junction vertices, and the tile clips don't meet.
   - Added T-junction repair (dead ends within 3 m snap onto the nearest
     segment) and seam joining. 96% of nodes are now connected.
   - Loops overshot by 1.4–2.6×, so the generator now rescales its circle once.
4. **Evidence size:** captures are JPEG (~0.3 MB) instead of PNG (~1 MB).

## Weights (packages/core/src/scoring.ts)

| Term | Input | Weight | Why |
| --- | --- | --- | --- |
| green | share of length in park / wood / grass, 0–1 | +1.0 | Dominant: 10 points of green are worth 0.1. |
| outAndBack | share retracing an earlier part the other way, r (0–0.5) | −0.8 per unit, plus −1.5 per unit above 0.15 | The street from your door and short router spurs are cheap; lollipops aren't. |
| variety | share within 20 m of last-7-day walks, 0–1 | −0.3 (waived for favourites) | Repeating yesterday's loop costs 30 points of green. |
| closeness | 1 at target → 0 at the ±10% edge | +0.05 | Tie-breaker only. |
| offLead | off-lead estimate, 0–1 | +0.3 | Placeholder input 0 until T10; re-tune then. |
| pins | dog pins within 50 m, capped at 5 | +0.02 each | Placeholder input 0 until T23. |

`pickBest` keeps loops within ±10%. It skips any loop that shares more than
60% of its length (within 20 m) with a better pick. It returns why each
other loop was dropped (`out_of_window`, `near_duplicate`, `outranked`) and a
`shortfall` reason when fewer than 3 qualify.

## How to rerun

```sh
pnpm --filter @offlead/pipeline exec tsx spikes/loop-quality.ts --fixtures   # or live: WORKER_URL=http://localhost:8791 …
pnpm --filter @offlead/pipeline exec tsx spikes/screenshot.ts               # writes these JPEGs (port 5177)
python3 -m http.server 5177 --directory pipeline                            # then open /spikes/render.html
```

- Tiles are served from core's fixtures first, then `pipeline/out/tile-cache`,
  then OpenFreeMap. `--offline` uses only the first two.
- Real addresses belong in `pipeline/out/starts.json` (git-ignored); pass
  `--starts out/starts.json`.
