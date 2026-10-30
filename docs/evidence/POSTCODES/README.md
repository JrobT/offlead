# Postcode lookup from our own data (no third party)

A typed postcode is looked up on the phone in the file for its area
(`/pc/<release>/<AREA>.json`), fetched from our own site; nothing goes to
postcodes.io any more. Built for real on 2026-10-30 with
`pnpm --filter @offlead/pipeline postcodes:build` (OS Code-Point Open
2026-08, release `2026-08-f89b9646`), then a production `vite build`
(`VITE_API_BASE` set to the https Worker, `VITE_DEV_PAGES=true` so `?state=ready`
gives fixture loops at the query's start without calling the Worker) and
`vite preview` on port 5175, at 375 × 812.

| File                    | What it shows                                                                                                                                                                       | Fixed after review                                                                                  |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `sw1a-1aa-loops.jpg`    | `sw1a 1aa` → loops start at 51.501, -0.1416 (Buckingham Palace, St James's Park beside it). The page fetched one same-origin file, `/pc/2026-08-f89b9646/SW.json`, and nothing else with the postcode | None                                                                                                |
| `eh1-2ng-loops.jpg`     | `eh1 2ng` → 55.949, -3.2015 (Haymarket, West End, Tollcross on the map). One request: `/pc/2026-08-f89b9646/EH.json`                                                                | None                                                                                                |
| `bt1-5gs-loops.jpg`     | `BT1 5GS` → 54.5978, -5.9305, the BT1 5 sector's position from OpenStreetMap (central Belfast). One request: `/pc/2026-08-f89b9646/BT.json`                                         | None                                                                                                |
| `je2-unsupported.jpg`   | A Jersey postcode: "We can't look up postcodes there yet. Use your location and we'll start from there." No request at all (no file for JE)                                         | None                                                                                                |
| `sizes.txt`             | Per-area postcodes, bytes and gzipped bytes for the whole build (121 files, 15.6 MB, 6.2 MB gzipped; largest `B`, 376 KB, 143 KB gzipped)                                           | —                                                                                                   |

A malformed postcode (`EH12NGEH12NG`, from a mistyped field) showed the
"doesn't look like a UK postcode" error with no request (checked in the
page's resource list). A production build with `public/pc` moved away failed
with "Production build refused: no postcode files in public/pc".

e2e: `goal.spec.ts` and `pages.spec.ts` on mobile-light, run without built
data as on CI: 19 of 19 passed (19 listed).
