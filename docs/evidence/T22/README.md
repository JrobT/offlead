# T22: Dog-data pipeline (GB): evidence

Built and run locally on the Greater London extract (OSM snapshot
2026-10-25, OS Open Greenspace 2026-04). The full-GB run only happens in CI.

## Files

| File | What it shows | What I fixed after reviewing it |
| --- | --- | --- |
| `counts-table.txt`, `counts.json` | Counts per category for Greater London against the committed local baseline (all 0.0%). `counts.json` also has the OSM timestamp, OS version and attribution strings. | Dog bins first read 1,059 against ~900 expected: 914 are plain `waste=dog_excrement`, about 145 more are multi-values such as `dog_excrement;trash`, which I deliberately count. After review round 1, `green_os` rose 5,684 to 5,938 and `green_os_aliased` fell 3,597 to 3,343: OS sites are no longer aliased to grass, wood or forest, and are ranked by IoU. |
| `build-greater-london.txt` | A full local build from a fresh download: PBF md5 verified against Geofabrik's `.md5`, OS GeoPackage cached by md5, osmium, OS merge, count check, tippecanoe, `pmtiles show`. About 25 s. | Logs were `.log` files, which `.gitignore` drops; renamed to `.txt`. |
| `pmtiles-show-pins.txt`, `pmtiles-show-green.txt` | `pmtiles show`: pins z12 to z14 (overzoomed by the client), green z10 to z15 (extend-zooms on), gzip MVT, `attribution` set (OSM credit; plus OS credit on green). | Pins were z10 to z16; now z12 to z14 as reviewed. Added `--attribution`, `--extend-zooms-if-still-dropping`. |
| `simulated-30pct-drop.txt` | The count check against a baseline inflated by 1/0.7: every category -30%, exit 1, no tiles built. | None: this is the proof the job fails. |
| `check-cli.txt` | `check.ts`, the CI drop check against the R2 baseline: no baseline fails (exit 1); no baseline with `--allow-no-baseline` passes; a 30% drop fails; a matching baseline passes. | New in review round 1. |
| `london-central-z14.png`, `london-suburban-z14.png`, `london-clapham-z15.png` | Pins and green over OpenFreeMap: central London, Hampstead Heath, Clapham Common. Re-captured after the tile changes: pins still render at z15 (overzoom works). | See "What the screenshots show". |

Screenshots come from `pipeline/preview.html` (MapLibre 6.16 + pmtiles 4.5 over
OpenFreeMap "positron"), served on port 5178 by `pipeline/preview-server.ts`
(HTTP Range support, as PMTiles needs) and captured with Playwright
(`pipeline/screenshot.ts`).

## Review round 1: what changed

| # | Change |
| --- | --- |
| 1 | **Drop check on the GB build.** The baseline is `counts-gb.json` in R2, next to the tiles. The `publish` job fetches it, runs `pipeline/check.ts`, uploads the tiles, and writes the new `counts-gb.json` last, so the baseline only moves after a successful upload. No baseline fails the job unless the manual run sets `allow_no_baseline: true`. A drop only counts if it is also at least 10 features (`MIN_ABS_DROP`), so `dog_pub` doesn't flap. The committed `pipeline/baselines/gb-greater-london.counts.json` is for **local runs only**; CI builds pass `--skip-check`. |
| 2 | **OS to OSM aliasing** (`lib/alias.ts`). Only park-like OSM kinds (`park`, `common`, `dog_park`, `recreation_ground`, `nature_reserve`), never grass, wood or forest. Candidates need more than 80% of the OS site covered, and the winner has the highest IoU, so an OS park 93% covered by its own OSM park beats a nature reserve that contains it (unit-tested in `alias.test.ts`, both input orders). An unnamed OSM park takes the OS site's name. |
| 3 | **Locked-down upload.** Separate `publish` job (`needs: build`) that downloads the built artifact, runs only on `main`, in the `data-prod` environment. wrangler comes from the workspace (`apps/worker`, 4.153.0, via `pnpm exec`), not `npx` latest. The build job has no secrets. |
| 4 | **WKB reader** rejects Z/M (ISO 1000+), EWKB flags and the GeoPackage extended flag with clear errors, asserts `z=0, m=0, srs_id=27700` from `gpkg_geometry_columns`, and drops zero-ring polygons. Tested with hand-made WKB buffers (`os-greenspace.test.ts`). |
| 5 | **`GridIndex`**: a query covering more than 400 cells now scans all sites, so a big polygon still finds the small sites inside it (tested). |
| 6 | **tippecanoe**: pins `-Z12 -z14`, `--attribution` on both files, green `--extend-zooms-if-still-dropping`. |
| 7 | **Tags**: `dog` matched with `;`-aware `hasValue` (`dog=yes;leashed` is dog-friendly), tested. |
| 8 | **Downloads**: PBF verified against Geofabrik's `.md5` on every fresh download; `findOsGreenspace` checks `res.ok`. go-pmtiles publishes no checksum file, so the workflow pins the version and the tarball's sha256 (taken on first download, 2026-10-27) and checks it. |
| 9 | Evidence logs renamed from `.log` to `.txt`. |

`actionlint` is clean on `.github/workflows/dog-data.yml`.

## Acceptance criteria

| Criterion | Status | Evidence |
| --- | --- | --- |
| Both PMTiles produced, readable by range request | Built and range-read locally (`206` from the preview server, rendered). R2 upload not tried: Cloudflare isn't connected. | `pmtiles-show-*.txt`, screenshots |
| Greater London counts in line with taginfo | Yes: 559 water, 914 strict dog bins (1,059 with multi-values), 84 dog parks, 66 dog pubs, 43,511 OSM green polygons. | `counts-table.txt` |
| A simulated 30% drop fails the job | Yes, exit 1, locally and through `check.ts`. Also unit-tested. | `simulated-30pct-drop.txt`, `check-cli.txt`, `drop-check.test.ts` |
| `pnpm pipeline:build -- --country gb` locally, then `pmtiles show` | Run with `--region greater-london`; full GB is CI-only (~1.9 GB PBF). | `build-greater-london.txt` |
| Trigger the workflow manually, check R2 objects | Not possible yet: no Cloudflare secret, and the workflow isn't on the default branch. | n/a |

## What the screenshots show

- **Dog bins and water points do sit in the parks.** On Hampstead Heath the
  dog bins (orange) line the paths, ponds and car parks; the two dog parks
  (purple) are on the heath; water points (blue) are at the ponds. Clapham
  Common has a bin or two plus water points at its edges.
- **Odd: the Royal Parks have almost no dog bins** (Hyde Park, St James's
  show only plain bins and fountains). That looks like an OSM mapping gap
  rather than a pipeline bug (not checked against the Royal Parks' own data).
  Pin density will vary a lot by borough, so the app shouldn't treat "no dog
  bin" as "none here".
- **Odd: translucent green stacks.** Where OSM maps a park, a wood and a
  grass patch on top of each other, the fills darken (Hampstead Heath). Green
  polygons overlap, so green-share maths in T23 must union them, not sum areas.
- **OS Open Greenspace fills gaps.** Amber (OS-only) sites are mostly small
  gardens, churchyards, playing fields and playgrounds in built-up streets
  that OSM hasn't mapped as parks. Since round 1 a few small amber sites also
  show inside OSM grass or wood polygons (Clapham); that is intended, since
  grass and wood no longer swallow them as aliases.
- Plain bins (grey, 8,940) are noisy at z14 and below. The preview draws them
  under the dog pins; the app should do the same, or hide them below z15.

## Counts (Greater London)

| Category | Count | Taginfo-ish expectation |
| --- | ---: | --- |
| water | 559 | ~560 |
| dog_bin | 1,059 (914 strict) | ~900 |
| dog_park | 84 | > 80 |
| dog_pub | 66 | ~66 |
| bin | 8,940 | not given |
| green_osm | 43,511 | thousands |
| green_os (OS only) | 5,938 | n/a |
| green_os_aliased (OS aliased to an OSM park) | 3,343 | n/a |

## Decisions

- **No GDAL.** `ogr2ogr` isn't installed, so `pipeline/lib/os-greenspace.ts`
  reads the OS **GeoPackage** itself: SQLite through `node:sqlite` (built into
  Node 22), WKB decoded by hand, then BNG (EPSG:27700) to WGS84 through
  `proj4`. The GB GeoPackage is one 59 MB file (the Shapefile and GML
  editions are 53 tiles each). Reprojection uses the standard Helmert datum
  shift, good to a few metres; it doesn't use the OSTN15 grid.
- **OS sites kept.** All functions except allotments, bowling greens, golf
  courses, other sports facilities and tennis courts. The OS function is kept
  as `kind`.
- **Pin and green properties.** Pins: `id` (`osm:n123`), `type`, `name`,
  `source`. Green: `park_id` (`osm:w123`, `osm:r45`, `os:<guid>`), `kind`,
  `source`, `name`, `dog`, `aliases` (`os:<id>,os:<id>`). Layers `pins`, `green`.
- **Local region.** `pipeline/regions.json` has `regions.greater-london`
  (extract URL plus a bbox used to clip the national OS file), so a local run
  also keeps OS sites in the bbox corners outside the Greater London boundary.
- **Baselines.** Committed `pipeline/baselines/*.counts.json` are for **local
  runs only**. CI uses the R2 `counts-gb.json` (see review item 1).

## Needs the founder (Cloudflare and GitHub setup)

- Create the R2 bucket (the workflow assumes `offlead-data`; change `R2_BUCKET`
  in `.github/workflows/dog-data.yml` for another name).
- **Scope the Cloudflare API token to that single bucket** (R2 Object Read and
  Write on `offlead-data` only; no account-wide or other permissions).
- Create the GitHub environment **`data-prod`** and put `CLOUDFLARE_API_TOKEN`
  and `CLOUDFLARE_ACCOUNT_ID` in it as environment secrets, not repo secrets.
  Add deployment branch rules: restrict it to `main`, and add a required
  reviewer if you want a manual gate on the weekly publish. Until the token
  exists the publish job runs, skips everything and prints a notice.
- First publish: run the workflow manually with `allow_no_baseline: true`.
  Every later run needs the baseline in R2 and fails without it.
- `wrangler r2 object put --file` may refuse files over about 300 MB. The GB
  green file could pass that. If the upload step fails on size, switch that
  step to the S3 API (rclone or `aws s3 cp`) with R2 S3 credentials.

## Open items (not done yet)

- **Full-GB scale run** and its disk and memory tuning: `-t $RUNNER_TEMP` for
  tippecanoe, deleting intermediates, `--max-old-space-size`, `df -h` in the
  log. Needs Cloudflare connected; the coordinator will schedule it.
- **Versioned R2 keys with a manifest**, so the app can't read a half-uploaded
  pair and a bad week can be rolled back.
- **`park_id` stability.** Watch how often OSM ids and OS aliases change week to
  week; T23 will index aliases.
- **Pin actions by commit SHA** (they use version tags now).
- Reprojection with OSTN15 for sub-metre OS geometry, if it ever matters.

## New dependencies (pipeline only)

`@turf/area`, `@turf/bbox`, `@turf/helpers`, `@turf/intersect`,
`@turf/point-on-feature` (all 7.4.0, the Turf in SPEC §12), `proj4` 2.22.0
(not in SPEC §12), `@types/geojson`, `playwright` 1.64.1 (dev: screenshots).
