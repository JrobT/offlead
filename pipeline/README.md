# Dog-data pipeline

Builds `pins-<country>.pmtiles` and `green-<country>.pmtiles` (SPEC F13), England's open
access land as `access-<country>.pmtiles` (T41, below), and the avoid-areas file for quiet mode
(below).

```sh
pnpm pipeline:build -- --country gb                          # full GB (CI)
pnpm pipeline:build -- --country gb --region greater-london  # ~130 MB, local
pnpm pipeline:build -- --country gb --region greater-london --update-baseline
# offline, from files already on disk (read-only, no download, no network for either):
pnpm --filter @offlead/pipeline data:build --country gb --pbf <gb.osm.pbf> --os-zip <opgrsp_gpkg_gb.zip>
```

Needs `osmium`, `tippecanoe` and `pmtiles` on PATH, plus `unzip` and Node 22.
Downloads are cached in `out/downloads/` (git-ignored) by ETag / Last-Modified
(Geofabrik) or md5 (OS). Outputs land in `out/`: the PMTiles, `counts.json`
and a counts table. Region runs name their files `pins-gb-greater-london.pmtiles`.

| File                                                 | Role                                                                       |
| ---------------------------------------------------- | -------------------------------------------------------------------------- |
| `countries.json`                                     | Countries the weekly job builds (`["gb"]`).                                |
| `regions.json`                                       | Per-country PBF URL, OS merge switch, and smaller regions for local runs.  |
| `filters.osmium.txt`                                 | `osmium tags-filter` expressions.                                          |
| `lib/tags.ts`                                        | The tag to `PinType` / green-kind mapping and OSM id decoding.             |
| `lib/os-greenspace.ts`                               | OS Open Greenspace GeoPackage reader (no GDAL).                            |
| `lib/overlap.ts`                                     | Spatial index and the "OS site more than 80% covered by an OSM park" test. |
| `lib/drop-check.ts`                                  | The 20% sanity check and the counts table.                                 |
| `baselines/`                                         | Committed counts the next build is compared with.                          |
| `preview.html`, `preview-server.ts`, `screenshot.ts` | Map preview on port 5178 and a Playwright screenshot of it.                |
| `parks-batches.ts`, `scripts/load-parks.ts`          | The D1 `parks` table: sorted batches + manifest, and the budgeted loader.  |

**Baselines.** `baselines/` holds committed counts for **local runs only**. CI
builds with `--skip-check`; its baseline is `counts-gb.json` in R2, checked by
`check.ts` in the locked-down `publish` job and rewritten only after the tiles
upload. Locally the build exits non-zero, before building tiles, if any
category is more than 20% (and 10+ features) below its baseline. See `docs/evidence/T22/README.md` for decisions and
open items.

**D1 parks.** `pnpm --filter @offlead/pipeline parks:batches -- --country gb`
writes the reportable parks as SQL batches (`out/parks-d1/`), and `parks:load`
applies them a budget at a time (10k D1 rows written a run by default, never
past 60k for the day; `--remote` needs `--i-understand-this-writes-to-production`).
Weekly: the `dog-data` workflow loads only what changed, and the loader's state
lives in CI, so don't load parks by hand as well (runbook, "Weekly parks refresh
(CI)"). See `docs/evidence/PARKS/README.md`.

## Open access land (T41)

`access-gb.pmtiles` is England's open access land: Natural England's CRoW Act 2000 Access Layer
(Open Government Licence v3.0; Open Country, Registered Common Land and Section 16 dedicated
land). It is built by the same `pnpm pipeline:build -- --country gb` (the `access` switch in
`regions.json`), first, so a failed download shows at once. The phone tests a loop's line
against the polygons (`packages/core/src/accessLand.ts`); nothing about the loop is sent.

```sh
pnpm --filter @offlead/pipeline data:access                         # download (cached 30 days) and build
pnpm --filter @offlead/pipeline data:access --zip <file.geojson.zip> # a download you already have, as it is
pnpm --filter @offlead/pipeline data:access --geojson <file>         # an unzipped GeoJSON, as it is
pnpm --filter @offlead/pipeline data:access --region greater-london  # a local test file, clipped
# the full build takes the same switches: --access-zip, --access-geojson, --skip-access
```

- **Download:** one zipped GeoJSON from the data service (the data.gov.uk record links it), 113 MB,
  312 MB unzipped, 42,054 features. It is already WGS84 (CRS84), so nothing is reprojected; a
  file that declares EPSG:27700 is reprojected with the same transform as OS Open Greenspace, any
  other CRS stops the build, and so does a feature outside England or far too few features.
  The server sends no ETag, so a copy fetched in the last 30 days is reused (CI starts empty).
- **Tiles:** layer `access`, polygons only, no properties (the attribute table is dropped), one
  zoom (z11, tiles about 12 km wide) with `--simplification=2`: the edge is within about 6 m of the
  source (checked against it: every disagreeing point of 12,000 sampled was within 5.1 m of a
  boundary, `docs/evidence/T41/accuracy.txt`). The archive is 2.0 MB; the publish cap is 8 MiB.
- **Credit:** the attribution is in the archive's metadata ("database right" and the data's year,
  taken from the file's date), the terms' credits and the map's credits panel.
- Not counted in `counts.json` (the drop check): the build stops on its own checks instead.

## Pins, dog rules and avoid-areas (T38)

**Pins archive** (`pins-gb.pmtiles`, z12 to z14, two layers, same file as before so the R2
file set and the publish guard are unchanged):

| Layer   | Features                                                                                                                                                          |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pins`  | Points: `id` (`osm:n123`), `type`, `source`, `name`. Types: `water`, `dog_bin`, `dog_park`, `dog_pub`, `dog_cafe`, `vet`, `bag_dispenser`, and `bin` (not drawn). |
| `rules` | Areas (Polygon/MultiPolygon) and ways (LineString/MultiLineString) with `id`, `rule` (`no`, `leashed`, `conditional`), `cond` (raw `dog:conditional`), `name`.    |

- `dog_cafe`: `amenity=cafe` or `restaurant` with `dog=yes` (like `dog_pub`).
- `vet`: every `amenity=veterinary`. OSM opening hours are too patchy to pick out the
  emergency ones.
- `bag_dispenser`: `vending=excrement_bags` on its own. On an `amenity=waste_basket` it is
  still a `dog_bin`.
- `rules` come from `dog=no`, `dog=leashed` and `dog:conditional` on areas and ways, never
  points. `dog:conditional` wins over `dog` (it changes with the season, so it is shown as
  conditions and never keeps a loop out). Premises (buildings, shops, pubs, cafes, ...) are
  left out: a pub that says `dog=no` says nothing about the path past it (`lib/tags.ts`,
  `dogRuleFor`). The app words these as "mapped rule", never the legal position.

**Avoid-areas** (for T39's quiet mode) are **not tiled and not uploaded to R2**. Every build
writes `out/avoid-<key>.geojsonseq` (git-ignored): GeoJSON text sequence, one Feature per
line, WGS84, no record separator. Properties: `id` (`osm:w123`, `osm:r45`, `osm:n6`),
`avoid` (`playground` or `school`), `name` (when mapped). Geometry: Polygon or MultiPolygon
for a mapped area, Point for a school or playground mapped as a node only (buffer it, about
50 m). Playgrounds with `access=private|no` are left out. `counts.json` has
`avoid_playground` and `avoid_school`. To look at them in the preview:

```sh
tippecanoe -o out/avoid-gb-greater-london.pmtiles -l avoid -Z12 -z14 --force out/avoid-gb-greater-london.geojsonseq
# then http://localhost:5178/?name=gb-greater-london&avoid=1
```
