# The living map's data (brand site hero)

`node pipeline/site-map/bake.mjs [workdir]` (from the repo root) bakes what the brand site's hero and
final call draw (`apps/web/brand/src/hero.ts`):

| Output (in `apps/web/brand/assets/`) | What                                                                                        |
| ------------------------------------ | ------------------------------------------------------------------------------------------- |
| `park.json`                          | Clapham Common's footpaths and three loops (20, 40 and 60 minutes), in metres on one grid   |
| `map-mask.webp`                      | The park as a mask: R green, G water, B built. 770 px wide, about 37 KB                      |

The steps, each a small script here:

1. `bake.mjs` fetches six OpenFreeMap z14 tiles over the Common (cached in the workdir).
2. `decode-tiles.mjs` decodes them to `map.json` (needs `@mapbox/vector-tile` and `pbf` from the pnpm store).
3. `route-loops.mjs` routes three loops on the footpaths with Dijkstra, preferring loops of the right
   length that never repeat a path, never cross themselves and are fairly round. It is seeded, so a
   re-run gives the same loops. Output: `vector.json`, copied to `park.json`.
4. `bake-mask.html` draws the mask in Chromium; `cwebp` shrinks it.

Map data is © OpenStreetMap contributors, via OpenFreeMap and OpenMapTiles (credited in the footer).
Posters of the finished hero come from `apps/web/scripts/brand-poster.mjs`, once this data is in.
These scripts were written for the V1 mock-up (`docs/evidence/V1/`) and are kept as they were, so they
are not linted or formatted.
