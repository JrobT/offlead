# T22 lessons

| Date | Task | What went wrong / what we learned | Rule from now on |
| --- | --- | --- | --- |
| 2026-10-27 | T22 | `osmium export` gives polygons ids like `a84` (an area id: 2 * way id, or 2 * relation id + 1), not `w42`. Using them raw would have made unstable, wrong `park_id`s. | Decode area ids in one function (`osmObjectId`, unit-tested) before building a `park_id`. |
| 2026-10-27 | T22 | OSM multi-values are `;`-separated. `waste=dog_excrement;trash` is a dog bin, but an `===` test calls it a plain bin. | Test OSM tag values with a split on `;`. In Greater London that is about 145 extra dog bins (914 strict, 1,059 counted). |
| 2026-10-27 | T22 | `ogr2ogr`/GDAL isn't installed, but OS Open Greenspace comes as a GeoPackage, which is SQLite plus WKB. | Read GeoPackages with `node:sqlite` and a 40-line WKB reader; don't add GDAL for one file. Check the format list from the OS Downloads API first: the GB GeoPackage is one 59 MB file. |
| 2026-10-27 | T22 | MapLibre GL 6.x ships ESM only (`dist/maplibre-gl.mjs`); the old `dist/maplibre-gl.js` script tag 404s. `circle-sort-key` is a layout property, not paint. | For a static MapLibre page, import the `.mjs` with `<script type="module">`; keep sort keys in `layout`. |
| 2026-10-27 | T22 | `waitForSelector` defaults to "visible"; a flag set on `<body>` timed out. Playwright also needs software GL in headless runs to draw MapLibre. | Wait with `state: 'attached'` on a data attribute, and launch Chromium with `--use-angle=swiftshader --enable-unsafe-swiftshader`. |
| 2026-10-27 | T22 | Overlapping OSM green polygons (park + wood + grass) stack and darken; summing their areas would overstate green share. | T23: union green polygons before computing green share. |
| 2026-10-27 | T22 | Royal Parks have almost no OSM dog bins. Pin density varies by borough. | Never present "no dog bin on the map" as "no dog bin here". |
| 2026-10-27 | T22 | A failed sanity check could leave last week's PMTiles in `out/` for the upload step. | The build deletes its own outputs first and checks counts before tippecanoe, so a failed run produces no tiles. |
| 2026-10-27 | T22 | The Bash tool refused compound commands (loops, `&&` chains with variables) in a worktree. | Run one plain command per call. |
