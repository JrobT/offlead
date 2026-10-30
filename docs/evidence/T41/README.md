# T41: open access land, "lead may be required" (England only)

Builds Option B of [`docs/audits/open-access-land.md`](../../audits/open-access-land.md):
a pipeline layer, `access-gb.pmtiles`, and a line on a loop's card when the loop
crosses England's open access land. The phone tests the shown loop's line against
the polygons it reads through the existing `GET /data/:file` path; nothing new is
sent to a server (decision 67). Licence: Open Government Licence v3.0, owner-approved.

## What was built

| Part               | Where                                                                                                                                                      |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Download and build | `pipeline/lib/access-land.ts` (stream, checks), `pipeline/lib/access-build.ts` (tippecanoe), `pipeline/access.ts` (CLI), `pipeline/build.ts` (GB build step) |
| Publish            | `pipeline/publish-files.json` (cap 8 MiB, served), the guard, Worker allow-list (read from the same file)                                                  |
| Core               | `packages/core/src/accessLand.ts`: decode, metres inside, 100 m threshold, season                                                                          |
| App                | `apps/web/src/lib/dogData/access.ts` (reader), `features/loops/useAccessLand.ts`, `LoopCard.tsx` (`AccessLandNote`), `LoopOptions.tsx` (details)           |
| Credit             | `apps/web/src/legal/content.ts` (with link support in both legal renderers), `MapCredits.tsx`, the loops map's credit line                                 |
| Docs               | runbook, `docs/audits/spend.md`, privacy, DPIA §11, `pipeline/README.md`, DESIGN.md §9 row                                                                 |

## Measurements

| What                    | Value                                                                                                                  |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Source                  | `CRoW_Act_2000_Access_Layer.geojson.zip`, data.gov.uk record `05fa192a-...`, 112,733,429 bytes, 312 MB unzipped        |
| Features                | 42,054 (68,024 polygons); already WGS84 (CRS84), so no reprojection was needed                                         |
| **Archive**             | **`access-gb.pmtiles`, 2,019,789 bytes (1.93 MiB)**, 994 tiles at z11, largest tile 23 KB gzipped                      |
| Cap                     | 8 MiB in `publish-files.json` (4x); total publish 478.9 MiB, 35 Class A (dry run, [spend audit](../../audits/spend.md)) |
| Build time              | under a minute on the Mac (2.3 s to stream the GeoJSON, the rest tippecanoe)                                           |
| First-load JS           | 144.8 KB gzip, unchanged (`bundleBudget.test.ts`); the reader, hook and card code are in the lazy loops chunk          |
| Options tried (tippecanoe) | z12 s=1: 3.9 MB; z12 s=4: 2.5 MB; z11 s=2: 2.0 MB (chosen); z13 s=4: 3.9 MB                                         |

Files here: `accuracy.txt` (archive against the source), `real-places.txt` (real tiles,
real places), `archive-show.txt` (`pmtiles show`).

### Accuracy

12,000 sampled points (6,000 within 40 m of a source boundary vertex, 6,000 uniform in
polygon boxes), inside or outside by the source polygons and by the decoded tiles.
828 points disagree (7%, as the layer is mostly edge: 68,024 small polygons), and **every
one is within 5.1 m of a source boundary (median 0.4 m)**. Against the 100 m threshold
and 10 m sampling this is nothing.

### Real places (`real-places.txt`)

A 1.4 km square from a public point, tested with the app's own reader and the 100 m rule:

- Haytor Rocks (Dartmoor), Kinder Scout edge (Peak District): all 1,400 m inside, banner.
- Ashdown Forest (East Sussex): 457 m; Box Hill (Surrey): 311 m, banner.
- Hampstead Heath, Richmond Park, Clapham Common, Regent's Park (London): 0 m, no banner.

No banner in London is correct for this layer (urban commons and Royal Parks are not in
it) and, as the audit says, never means "no lead rule".

## Screenshots

`EVIDENCE_TASK=T41 PORT=5174 pnpm --filter @offlead/web exec playwright test e2e/access-land.spec.ts --workers=3 --project=mobile-light`
at 375 px, one fixed date per test (12 May for the lead season, 30 October for the rest).
Dark is the same page after switching the colour scheme.

| File                                                | Shows                                                                                                                | Fixed after review                                                                                                                                  |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `access-spring--mobile-light.png`                   | Card on open access land, 12 May: "Dogs on a lead here. Part of this loop crosses open access land. Check signs on the day." | First build put the whole audit banner (7 lines and a link) on the card: the sheet grew to 88% of the screen and the loop was squeezed into a 56 px strip. The card now carries the title and gist (3 lines, as long as the livestock line it replaces) and the full wording moved to "About this loop". |
| `access-spring-dark--mobile-light.png`              | The same in the dark theme                                                                                           | Contrast checked against DESIGN.md: `text` on `surface`, bold lead-in only                                                                          |
| `access-spring-full--mobile-light.png`              | Full sheet: the full banner under the card, with the link to the rules                                               | The pink line under the handle is its keyboard focus ring (the test focuses it to snap up)                                                          |
| `access-autumn--mobile-light.png`                   | 30 October: "Lead near livestock. Part of this loop crosses open access land. ..."                                   |                                                                                                                                                     |
| `access-autumn-full--mobile-light.png`              | Full sheet in autumn: lead near livestock, and "From 1 March to 31 July it is needed everywhere on this land."        |                                                                                                                                                     |
| `access-130--...`, `access-130-dark--...`           | 130% text, light and dark: half sheet squeezed to 65% (the card has notes), loop framed, body scrolls                | A card with any note line already needs this; the test now reads the note to its end above the buttons                                              |
| `access-130-full--...`                              | 130% text, full sheet                                                                                                |                                                                                                                                                     |
| `access-200--...`, `access-200-dark--...`, `access-200-full--...` | 200% text: the card note is read by scrolling the body (it is taller than the 166 px body), full sheet shows the banner and the link | The first test demanded the whole note in view at once; at 200% that cannot be, so it now checks the end of the note clears the buttons              |

## Criteria

See the report; each is covered by:

- Pipeline: `pipeline/lib/access-land.test.ts` (9), `publish-guard.test.ts`, a full `build.ts` run with
  `--pbf`/`--os-zip`/`--access-zip` on a Richmond Park extract (region run, clipped to 27 KB),
  the publish dry run over the real pins and green plus the new archive.
- Core: `accessLand.test.ts` (10).
- App: `access.test.ts` (7), `LoopCard.access.test.tsx` (10), `MapCredits.test.tsx`, `legal.test.tsx`.
- e2e: `access-land.spec.ts` (4), and `pins`, `loops-text-scale`, `j1-find-loop`, `d67-walking` still pass.
