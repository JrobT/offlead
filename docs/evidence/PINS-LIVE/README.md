# PINS-LIVE: are the live dog pins drawn and counted?

Question: on production, a W2 2UH (Hyde Park) search says "Dog spots aren't mapped here yet" and
the map shows no pins. Is the data or the app wrong?

Answer: neither. The live archive has the schema the app reads, the app reads and draws it, and
Hyde Park's loops from W2 2UH simply have no dog spot within 50 m (nor 150 m) of them in
OpenStreetMap. Clapham Common and the Serpentine side of Hyde Park show pins on production today.

## The archive (read through the Worker, 4 range requests, `Origin: https://offlead.pages.dev`)

- `pins-gb.pmtiles`: PMTiles spec 3, 6.4 MB, tile type MVT, gzip tiles, z12 to z14, bounds
  -7.82, 49.91, 1.76, 60.81, one layer `pins`, fields `id`, `name`, `source`, `type`,
  88,614 features, built with tippecanoe 2.79 (`-l pins -Z12 -z14`), version "2".
- That is the schema `packages/core/src/dogData.ts` and `apps/web/src/lib/map/pinsLayer.ts` read
  (`PINS_SOURCE_LAYER = 'pins'`, `type` in water / dog_bin / dog_park / dog_pub, z13 and up).
  Nothing to rebuild or republish.
- z14 tile 8184/5448 (Hyde Park, the Serpentine to Knightsbridge): 63 features, 54 `bin`, 8
  `water`, 1 `dog_bin`. The publisher was right. It is saved as a test fixture and pinned in
  `packages/core/src/dogData.test.ts`.
- The Worker answers 206 with `Content-Range`, `ETag`, `Access-Control-Allow-Origin:
  https://offlead.pages.dev` and `Access-Control-Expose-Headers: Retry-After, ETag, Content-Range`,
  and the cache hits (`x-offlead-cache: HIT`). Without that origin (localhost) it answers 403, so
  checks from a dev server need a route that adds the origin.

## What the app does with it (checked three ways)

1. `loadDogData` (the card side) run in Node over the live archive for the Hyde Park loops' box:
   4 tiles per archive, 30 pins and 363 green polygons decoded.
2. The production site driven headless (Playwright, real basemap, real Worker, a geolocation in
   place of the postcode): the map's `data-pins` is `ready` and `data-pins-rendered` is 3 at
   Clapham, 2 at the Serpentine; the cards say "3 dog spots", "1 dog spot".
3. The local dev build against the production data (same result, pins drawn).

For the three W2 2UH loops (seeds 24, 25, 26 of the live response) the nearest pin is more than
150 m from the line (`pinsNearLine` at 50 m and at 150 m both return none), so each card falls to
"not mapped here yet". The map shows the pins that exist: a water point at the left edge of the
light screenshot below. Zooming in only narrows the view, so it shows fewer: 3, then 1, then 0.

Why so few: the pins are what OSM has. Hyde Park has about 54 plain bins and a handful of
fountains, one dog bin (`waste=dog_excrement`) in this tile, and no dog park.

## Pictures (production site, 390 x 844 at 2x, 2026-10-30)

| File | What it shows |
| --- | --- |
| `hyde-park-north-w2-2uh--light.png`, `--dark.png` | W2 2UH. Three loops, none within 50 m of a spot: the card says "Dog spots aren't mapped here yet." A water pin sits at the left edge of the map. |
| `hyde-park-serpentine--light.png`, `--dark.png` | A start on the south shore of the Serpentine (51.5052, -0.1668). Water and dog bin pins drawn; "1 dog spot" on each card. |
| `clapham-common--light.png`, `--dark.png` | Clapham Common start (51.4588, -0.1475). Four pins drawn (water, dog bin, ...); "3 dog spots" on the first card, "1 dog spot" on the second, "not mapped here yet" on the third (57% green, north side). |

Dark is dark (tokens, basemap and pin discs); pins use the theme's colours in both.

## What this does not fix, and a suggestion

The card's note is one string for two cases: no dog data for the area, and data but nothing along
this loop (`loopStrings.noPins`, "not mapped here (or none along the way)"). In Hyde Park the
second case reads as a bug. Telling them apart needs "the area has pins" carried to the card
(from `loadDogData`'s result, through `Loop` or `LoopsState`), so it is a contract change; it is
left for a task of its own. A softer copy that is true in both cases would do without it.
