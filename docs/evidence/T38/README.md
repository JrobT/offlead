# T38: Dog data, more pins and mapped dog rules

Built locally from the GB extract of 2026-10-27 (the one `pins-gb.pmtiles` live in R2 was built
from) and OS Open Greenspace 2026-04, read-only. Nothing was read from, listed in or written to
R2, and nothing was published or deployed. Every place in the images is in London.

## What changed

- **Pins** (`pipeline/lib/tags.ts`): `vet` (every `amenity=veterinary`), `dog_cafe`
  (`amenity=cafe|restaurant` with `dog=yes`), `bag_dispenser` (`vending=excrement_bags` not on a
  waste basket). On the map: Phosphor `Stethoscope`, `Coffee` and `Bag`, same 28 px disc as the
  others (DESIGN.md §7, updated). Map-only: they are not in `Loop.pins` or a loop's "dog spots"
  count, so loop ranking is unchanged and `walk.ts` was not touched.
- **Dog rules**: a `rules` layer in the same pins archive (areas and ways with `rule` =
  `no` / `leashed` / `conditional`). The app reads it with the pins (`pinsArchiveFromTile`),
  drops a loop that has 30 m or more inside a mapped `dog=no` area or along a `dog=no` way
  (`features/loops/rankLoops.ts`, reason `dog_no` in `dropped`), and shows "Mapped rule: dogs on
  lead on part of this loop. Check the signs." under the "Passes" line when 30 m or more of the
  shown loop is on a `dog=leashed` rule ("conditions for dogs" for `dog:conditional`).
  `dog:conditional` never keeps a loop out. Premises (buildings, shops, pubs, cafes) are left
  out of the rules.
- **Avoid-areas** (playgrounds, schools): `pipeline/out/avoid-<key>.geojsonseq`, a local file for
  T39, never tiled and never uploaded. Format in `pipeline/README.md`.

## Files

| File                                                | What it shows                                                                                                                                  | Fixed after looking                                                                                      |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `summary.csv`                                       | Sizes against the old archives and the caps, and every count                                                                                   | Totals recomputed from the files                                                                         |
| `pins-light--mobile-light.png`, `pins-dark--...`    | Loops screen (e2e, Clapham Common fixture): the vet (Stethoscope) and cafe (Coffee) pins on the map, "2 dog spots" unchanged, the mapped rule line | Checked the line wraps cleanly at 360 px in both themes; the dark theme is genuinely dark                |
| `pins-paris-not-mapped--mobile-light.png`           | Outside the archive: no pins, no error                                                                                                         | None                                                                                                     |
| `london-central-rules-z16.png`                      | Pipeline preview: the `dog=no` rule on St James's Square gardens, a dog cafe pin                                                               | Preview legend extended with the new pins, rules and avoid-areas                                         |
| `london-regents-park-pins-z15.png`                  | Regent's Park: pins as before, no regressions                                                                                                  | None                                                                                                     |
| `london-clapham-avoid-z15.png`                      | Clapham: avoid-areas (purple: playgrounds, schools), `dog=no` areas, a vet                                                                     | The avoid layer is drawn only with `?avoid=1` (it is not in the archives)                                |
| `london-kensington-gardens-lead-rules-z15.png`      | Kensington Gardens: `dog=leashed` on the Round Pond and North Flower Walk (orange lines), a vet                                                | None                                                                                                     |
| `london-stoke-newington-dispenser-z17.png`          | A bag dispenser (magenta) and a cafe pin, two `dog=no` areas                                                                                   | None                                                                                                     |

## Sizes (full GB build, 12 min 13 s)

| Archive            | Old (live)  | New         | Cap                |
| ------------------ | ----------- | ----------- | ------------------ |
| `pins-gb.pmtiles`  | 6,444,708   | 7,998,554   | 67,108,864 (11.9%) |
| `green-gb.pmtiles` | 492,182,182 | 492,182,213 | 1,610,612,736      |
| total uploaded     | 498,627,396 | 500,181,465 | 4,294,967,296      |

Reads: R2 operations are counted per request, not per byte, so the read caps
(`DATA_R2_DAILY_BUDGET` 3,000 a day) are untouched. A pins tile is 280 bytes on average (was
249). The old categories (water, dog bins, dog parks, dog pubs, bins, green) came out with
identical counts, so nothing regressed.

## Publishing to R2 (the owner decides)

Nothing here needs a new bucket, key, Worker route or cap: same three objects, same keys, and
`pipeline/publish-files.json` is unchanged. To get the data live the owner must:

1. Approve a publish run (the weekly `dog-data` workflow, or the Mac script) with
   `CLOUDFLARE_API_TOKEN` in `data-prod`, after this branch is merged: it uploads
   the same three objects (pins one put, green 30 parts of 16 MiB, then the baseline).
2. Note that `counts-gb.json` gains new categories. They cannot fail the drop check (no baseline
   for them); the first run after seeds the baseline.
3. Deploy the web app after the data, so a phone that has the new app finds a pins file with a
   `rules` layer (the app copes with the old file: no rules, no new pins).

## Checks

`pnpm lint`, `format:check`, `typecheck` and `test` pass (core 477, pipeline 232, web 1081,
worker 516). e2e (`--workers=3`): `pins.spec.ts`, `j1-find-loop`, `loops-by-square`,
`loops-text-scale`, `map.spec` and `a11y-audit` pass. The real-tile test
(`packages/core/test-fixtures/pins-gb-v3-14-8184-5447.pbf.gz`) pins the new schema.
