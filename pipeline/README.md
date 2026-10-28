# Dog-data pipeline

Builds `pins-<country>.pmtiles` and `green-<country>.pmtiles` (SPEC F13).

```sh
pnpm pipeline:build -- --country gb                          # full GB (CI)
pnpm pipeline:build -- --country gb --region greater-london  # ~130 MB, local
pnpm pipeline:build -- --country gb --region greater-london --update-baseline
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
Weekly: `parks:batches -- --since <last manifest>` loads only what changed. See
`docs/evidence/PARKS/README.md`.
