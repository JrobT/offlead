# T22: Dog-data pipeline (GB): evidence

Built and run locally on the Greater London extract (OSM snapshot
2026-10-25, OS Open Greenspace 2026-04). The full-GB run only happens in CI.

## Files

| File | What it shows | What I fixed after reviewing it |
| --- | --- | --- |
| `counts-table.txt`, `counts.json` | Counts per category for Greater London, compared with the committed baseline (all 0.0%, all ok). `counts.json` also carries the OSM timestamp, OS version and the attribution strings. | Dog bins first read 1,059 against the ~900 expected. 914 of them are plain `waste=dog_excrement`; about 145 more are multi-values such as `dog_excrement;trash`, which I deliberately count (see lessons). |
| `build-greater-london.log` | A full local build, end to end: cached download (304), osmium, OS merge, sanity check, tippecanoe, `pmtiles show`. About 25 s. | Absolute paths stripped from the log. |
| `pmtiles-show-pins.txt`, `pmtiles-show-green.txt` | `pmtiles show` for both outputs: z10 to z16 pins (5,316 tiles, 1.6 MB), z10 to z15 green (5,772 tiles, 12 MB), gzip MVT, attribution in the description. | Tiles were named after the full output path; now `-n pins-gb-greater-london` etc. |
| `simulated-30pct-drop.log` | The sanity check against a baseline inflated by 1/0.7, so every category is down 30%. Exit code 1, every category FAIL, no tiles built. | None; this is the proof the job fails. |
| `london-central-z14.png` | Pins and green over OpenFreeMap, central London (Hyde Park, St James's, Soho). | See "What the screenshots show". |
| `london-suburban-z14.png` | Hampstead Heath and Gospel Oak. | As above. |
| `london-clapham-z15.png` | Clapham Common at z15. | As above. |

Screenshots come from `pipeline/preview.html` (MapLibre 6.16 + pmtiles 4.5 over
OpenFreeMap "positron"), served on port 5178 by `pipeline/preview-server.ts`
(which supports HTTP Range, as PMTiles needs) and captured with Playwright
(`pipeline/screenshot.ts`).

## Acceptance criteria

| Criterion | Status | Evidence |
| --- | --- | --- |
| Both PMTiles produced, readable by range request | Built and range-read locally (`206` from the preview server, rendered in the map). R2 upload not tried: the founder hasn't connected Cloudflare. | `pmtiles-show-*.txt`, screenshots |
| Greater London counts in line with taginfo | Yes: 559 water, 914 strict dog bins (1,059 with multi-values), 84 dog parks, 66 dog pubs, 43,511 OSM green polygons. | `counts-table.txt` |
| A simulated 30% drop fails the job | Yes, exit 1. Also unit-tested. | `simulated-30pct-drop.log`, `pipeline/lib/drop-check.test.ts` |
| `pnpm pipeline:build -- --country gb` locally, then `pmtiles show` | Run with `--region greater-london`; full GB is CI-only (the PBF is ~1.9 GB). | `build-greater-london.log` |
| Trigger the workflow manually, check R2 objects | Not possible yet: no Cloudflare secret, and the workflow isn't on the default branch. | n/a |

## What the screenshots show

- **Dog bins and water points do sit in the parks.** On Hampstead Heath the
  dog bins (orange) line the paths, ponds and car parks; the two dog parks
  (purple) are on the heath; water points (blue) are at the ponds. Clapham
  Common has a bin or two plus water points at its edges.
- **Odd: the Royal Parks have almost no dog bins** (Hyde Park, St James's
  show only plain bins and fountains). That looks like an OSM mapping gap rather than a
  pipeline bug (not checked against the Royal Parks' own data). Pin density will vary a lot by
  borough, so the app shouldn't treat "no dog bin" as "none here".
- **Odd: translucent green stacks.** Where OSM maps a park, a wood and a
  grass patch on top of each other, the fills darken (Hampstead Heath). Green
  polygons overlap, so any green-share maths in T23 must union them, not sum
  areas.
- **OS Open Greenspace fills gaps rather than duplicating.** Amber (OS-only)
  sites are mostly small gardens, churchyards, playing fields and
  playgrounds in built-up streets that OSM hasn't mapped as parks. 39% of OS
  sites in the London box matched an OSM polygon and were dropped as aliases,
  which is why the big parks show OSM green only.
- Plain bins (grey, 8,940) are visually noisy at z14 and below. The preview
  draws them under the dog pins; the app should do the same, or hide them
  below z15.

## Counts (Greater London)

| Category | Count | Taginfo-ish expectation |
| --- | ---: | --- |
| water | 559 | ~560 |
| dog_bin | 1,059 (914 strict) | ~900 |
| dog_park | 84 | > 80 |
| dog_pub | 66 | ~66 |
| bin | 8,940 | not given |
| green_osm | 43,511 | thousands |
| green_os (OS only) | 5,684 | n/a |
| green_os_aliased (OS covered > 80% by OSM) | 3,597 | n/a |

## Decisions

- **No GDAL.** `ogr2ogr` isn't installed, so `pipeline/lib/os-greenspace.ts`
  reads the OS **GeoPackage** itself: SQLite through `node:sqlite` (built into
  Node 22), WKB decoded by hand, then BNG (EPSG:27700) to WGS84 through
  `proj4`. The GB GeoPackage is one 59 MB file (the Shapefile and GML
  editions are 53 tiles each). Reprojection uses the standard Helmert
  datum shift, good to a few metres; it doesn't use the OSTN15 grid.
- **OS merge rule.** An OS site more than 80% covered (by area) by one OSM
  green polygon is not emitted; its id is added to that OSM polygon's
  `aliases` property (`os:<id>,os:<id>`). A site covered by several OSM
  polygons goes to the best-covering one, ties to the smaller polygon.
- **OS sites kept.** All functions except allotments, bowling greens, golf
  courses, other sports facilities and tennis courts. The OS function is kept
  as `kind` so the app can filter further.
- **Pin and green properties.** Pins: `id` (`osm:n123`), `type`, `name`,
  `source`. Green: `park_id` (`osm:w123`, `osm:r45`, `os:<guid>`), `kind`,
  `source`, `name`, `dog`, `aliases`. Layer names are `pins` and `green`.
- **Local region.** `pipeline/regions.json` has `regions.greater-london`
  (extract URL plus a bbox used to clip the national OS file). The local run
  therefore also keeps OS sites in the bbox corners outside the Greater London
  boundary; harmless for a test.
- **Tiles.** Pins z10 to z16 with no dropping at any zoom; green z10 to z15,
  simplified at low zooms, small polygons dropped as tiles fill up, full
  detail at z15.
- **Baselines.** `pipeline/baselines/<country>[-<region>].counts.json`,
  committed. Only `gb-greater-london` exists. The first CI run for full GB has
  no baseline, so it passes with a note; commit its `counts.json` as
  `pipeline/baselines/gb.counts.json` afterwards
  (`--update-baseline` writes the file).

## Needs the founder

- Create the R2 bucket (the workflow assumes `offlead-data`; change `R2_BUCKET`
  in `.github/workflows/dog-data.yml` if you pick another name) and add the
  repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Until
  then the workflow builds and skips the upload with a notice.
- After the first full-GB run, commit the baseline (above).
- `wrangler r2 object put --file` may refuse files over ~300 MB. The GB green
  file could pass that. If the upload step fails on size, switch that step to
  the S3 API (rclone or `aws s3 cp`) with R2 S3 credentials.

## New dependencies (pipeline only)

`@turf/area`, `@turf/bbox`, `@turf/helpers`, `@turf/intersect`,
`@turf/point-on-feature` (all 7.4.0, the Turf in SPEC §12), `proj4` 2.22.0
(not in SPEC §12), `@types/geojson`, `playwright` 1.64.1 (dev: screenshots).
