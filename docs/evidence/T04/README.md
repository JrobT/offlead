# T04 · Loop scoring in core, plus the quality spike

All runs below are **fixtures mode**: synthetic candidates routed on the
tiles' own road and path network, because the founder's ORS key doesn't
exist yet. The renders and CSVs were regenerated after the review fixes:
- the green allowlist;
- the 4 m edge tolerance;
- the 10 m out-and-back radius.

## Acceptance criteria

- [x] **Unit tests:** green share on fixture polygons, out-and-back
      detection and the window filter (`test-output.txt`: 79 core tests and
      2 spike tests).
- [ ] **Live run:** the spike produces 20 scored loop sets from ORS via the
      Worker, at least 15 with ≥ 3 loops within ±10%, and reports the median
      green share. **Not done; it waits for the ORS key.** Fixtures mode shows
      17/20, but that comes from the synthetic generator, which rescales once
      to hit the target. It says nothing about ORS.
- [ ] **Founder walks 3 spike loops** and rates each one. **Not done.**

## Files

| File | Shows | Review notes / what I fixed |
| --- | --- | --- |
| `test-output.txt` | Verbose Vitest output (79 core + 2 spike tests) | Includes the reviewer's diagonal-edge case. Also brute-force cross-checks: to 3 decimals on a routed loop over the Clapham tile and across the Heath tile seam, and to 2 decimals with the tolerance. |
| `summary.csv` | One row per set: candidates, number in window, median green share (all / in window / picks / dropped), pick seeds, green, out-and-back and distance, shortfall reason, duplicates, mostly-out-and-back counts, tile coverage | Final weights with the new allowlist. |
| `summary-linear-penalty.csv` | The same run without the steep out-and-back slope (`--weights '{"outAndBackExcess":0}'`) | For re-checking the tuning; see below. |
| `greenwich-park-20min.jpg` | #1 (42% green) goes into Greenwich Park itself; #3 is the town-centre street loop | **The WHS bug.** This street loop (seed 5) used to score **100%** green because the Maritime Greenwich World Heritage Site polygon covers the town. It now scores 3% (0% strictly inside green; the rest is the 4 m tolerance along a lawn). Pinned by a test on the saved Greenwich tile. |
| `greenwich-park-40min.jpg` | Picks 28%, 24% and 1% green; seed 1 (24% green, 29% retraced) ranked fourth | Seed 1 is the old "39%-green retraced loop": two thirds of its green was WHS. |
| `greenwich-park-40min-linear-penalty.jpg` | Without the steep slope, seed 1 is #3 instead of a 1%-green street loop | The one debatable effect of the steep penalty (see below). |
| `wandsworth-common-5000steps.jpg` | #3 is a proper loop through Wandsworth Common (40% green, 19% retraced) | With the steep slope. |
| `wandsworth-common-5000steps-linear-penalty.jpg` | Without the steep slope, #3 walks to the common's lake and back the same way (53% green, 31% retraced) | A genuine lollipop, not a classification artefact. This is the case the steep slope exists for. |
| `hampstead-heath-40min.jpg` | #1 (78%) and #2 (59%) go onto the Heath; rejects stay on the streets (0%) | Unchanged by the fixes. |
| `clapham-common-60min.jpg` | All three picks cross Clapham Common (64%, 37%, 23%); rejects head north into streets (0–1%) | #1 rose from 48% to 64%: the paths along the common's edges now count. |
| `victoria-park-5000steps.jpg` | #1 loops through Victoria Park (75%); seed 0 (66%) is dropped as a near-duplicate of #1 (68% shared) | The duplicate rule works as designed. Worth the founder's eye. |

## Do the picks favour parks?

Yes, more clearly than before the fixes. The picks' median green share is
**0.29**, against **0.19** for the median candidate (it was 0.28 against
0.23, inflated by the World Heritage Site and gardens). Per set, the picks
beat the dropped loops in 14 of 20 sets and tie (both 0) in 2. The 4 sets
where dropped loops are greener:

- `victoria-park-20min`: only 1 of 6 is in the window.
- `greenwich-park-20min`: a near-duplicate of #1 and an out-of-window loop.
- `greenwich-park-5000steps`: the greener ones are out of the window, or 22%
  retraced. They lose even with the linear penalty.
- `wandsworth-common-5000steps`: an out-of-window loop, and the 31%
  lollipop demoted by the steep penalty.

## Review fixes (second round)

1. **What counts as green is now an allowlist** (`GREEN_ALLOWLIST` in
   `tiles.ts`, pinned by a test). Before, the `park` layer was taken whole
   apart from two classes, so World Heritage Sites, "historic" areas and
   protected areas counted. Landcover took every `grass` subclass, including
   135–139 private gardens per tile, flowerbeds and allotments.
   - From `park`: `nature_reserve` only.
   - From `landcover`: `park`, `grass`, `grassland` (natural=grassland,
     e.g. Hampstead's meadows), `meadow`, `recreation_ground`,
     `village_green`, `scrub`, `heath`, `wood` and `forest`.
   - Out: gardens, allotments, golf courses, flowerbeds.
   - Cemeteries are in the `landuse` layer, which we don't load. Many UK
     cemeteries ban dogs or require leads, so they stay out.
2. **Edge tolerance:** length within 4 m of a green polygon's edge counts.
   It applies only to polygons of at least 0.5 ha, so it covers a park's edge
   and not a pavement beside a roadside verge. Without that limit, the
   Greenwich street loop picked up 7% from three verges.
   - Strict containment still counts for every size.
   - Pieces near an edge are classified in 1 m steps.
   - The old claim that an edge counts as inside is gone; it failed on
     diagonal edges.
3. **Out-and-back radius** is 10 m, down from 15 m, so loops round narrow
   strip parks and along opposite pavements don't count (tested).
4. **`pickBest`:**
   - It returns `counts` (candidates, in window, duplicates, mostly
     out-and-back in the window and among picks) and a `shortfall` with the
     reason plus the same counts.
   - When a duplicate is what came up short, the reason is now
     `too_similar`. It used to say `too_few_in_window` when fewer than 3
     were in the window.
   - Mostly out-and-back loops (≥ 25% retraced) are still shown when nothing
     better fits. That's the pending founder decision: `isMostlyOutAndBack` /
     `MOSTLY_OUT_AND_BACK` make either choice a one-line filter.
5. **Tile loader:**
   - A 3 s per-tile timeout (AbortSignal plus a hard deadline); a slow tile
     is skipped and reported in `failed`, with `coverage`.
   - The TileJSON is cached for the session; a failure isn't cached.
   - Gzip tiles are decompressed with `DecompressionStream`.
   - A 32-tile LRU of decoded green polygons, so a shuffle doesn't refetch.
6. **The out-and-back tuning, re-checked under the new classifier.** The
   steep slope changes the picks in 2 of 20 sets:
   - **Wandsworth 5,000 steps:** it replaces a genuine 53%-green lollipop
     (31% retraced) with a proper 40%-green loop through the common. This is
     what it's for, and it wasn't a WHS artefact.
   - **Greenwich 40 min:** it replaces a 24%-green loop retraced 29% with a
     1%-green street loop. Debatable.
   - No excess slope flips Wandsworth without also flipping Greenwich.
   - **Kept the steep slope** (0.8 per unit, plus 1.5 above 15%). Greenwich
     40 falls under the pending out-and-back decision: that loop is "mostly
     out-and-back".

## Earlier rounds (first commit)

- The first linear penalty picked ~30% out-and-backs. That led to the steep
  slope above; part of the Greenwich evidence for it turned out to be the
  WHS bug.
- The viewer's scored-green overlay is opaque and outline-free, because tile
  seams showed through otherwise.
- The synthetic generator repairs T-junctions and joins tile seams (32% of
  nodes were disconnected), and rescales its circle once.
- Captures are JPEG.

## Weights (`packages/core/src/scoring.ts`)

| Term | Input | Weight | Why |
| --- | --- | --- | --- |
| green | share of length in allowlisted green (with the 4 m edge tolerance), 0–1 | +1.0 | Dominant: 10 points of green are worth 0.1. |
| outAndBack | share retracing an earlier part the other way within 10 m, r (0–0.5) | −0.8 per unit, plus −1.5 per unit above 0.15 | The street from your door and short router spurs are cheap; lollipops aren't. |
| variety | share within 20 m of last-7-day walks, 0–1 | −0.3 (waived for favourites) | Repeating yesterday's loop costs 30 points of green. |
| closeness | 1 at target → 0 at the ±10% edge | +0.05 | Tie-breaker only. |
| offLead | off-lead estimate, 0–1 | +0.3 | Placeholder input 0 until T10; re-tune then. |
| pins | dog pins within 50 m, capped at 5 | +0.02 each | Placeholder input 0 until T23. |

## How to rerun

```sh
pnpm --filter @offlead/pipeline exec tsx spikes/loop-quality.ts --fixtures
WORKER_URL=https://<worker> pnpm --filter @offlead/pipeline exec tsx spikes/loop-quality.ts --starts out/starts.json
pnpm --filter @offlead/pipeline exec tsx spikes/screenshot.ts      # these JPEGs, static server on port 5177
python3 -m http.server 5177 --directory pipeline                   # then /spikes/render.html?set=…[&dir=…]
```

**Live mode:**
- It sends `Content-Type: application/json` and no `Origin` header, which
  the Worker on `main` allows.
- It keeps ≥ 11 s between requests (the Worker allows 6 a minute per IP).
- It retries 429 and 503 with backoff of 15 s, doubling, capped at 120 s, and
  honours `Retry-After`.
- Checked against the merged Worker on port 8791: with no ORS key it
  returns 500 `internal`, not 415 or 403, so the request format is accepted.
- Checked against a mock Worker on the same port that answers 429 first:
  one retry after 15 s, then requests 11.0 s apart, and picks identical to
  the fixtures run.

Tiles come from core's fixtures first, then `pipeline/out/tile-cache`, then
OpenFreeMap; `--offline` uses only the first two. Real addresses belong in
`pipeline/out/starts.json` (git-ignored).
