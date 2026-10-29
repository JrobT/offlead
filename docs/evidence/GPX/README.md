# GPX export (decision 55) and security finding L-8

What changed: GPX 1.1 export of one walk (walk detail) and of all walks (Settings); the
Android FileProvider narrowed to `cache/share/` (L-8).

| File | What it shows | Fixed after review |
| --- | --- | --- |
| `walk-detail-light-375--mobile-light.png`, `walk-detail-dark-375--mobile-light.png` | Walk detail at 375 px: the quiet "Export walk (GPX)" button between "Walk this loop again" and "Delete walk" | None needed |
| `settings-export-light-375--mobile-light.png`, `settings-export-dark-375--mobile-light.png` | Settings, new "Export your walks" section above "Your data", secondary button | The first dark capture was taken mid colour-transition (pale buttons); the spec now waits 600 ms after switching the scheme, and the recapture is the settled dark theme |
| `settings-export-empty-light-375--mobile-light.png`, `settings-export-empty-dark-375--mobile-light.png` | Empty state: "No walks to export yet. Finished walks will show up here." | None needed |
| `sample-walk.gpx` | One walk from the London fixture, as the web download | `xmllint --noout`: well formed |
| `sample-all-walks.gpx` | Two walks, oldest first; the older one has a pause, so it has two `<trkseg>` | `xmllint --noout`: well formed |
| `android-share-sheet.png` | Android 15 emulator (debug build): system share sheet with `offlead-walks-2026-10-29.gpx` | n/a |

Both screens are from `apps/web/e2e/gpx.spec.ts` (`EVIDENCE_TASK=GPX PORT=5178 playwright test e2e/gpx.spec.ts --project=mobile-light`, 3 passed). The spec only runs in mobile-light.

## Android check (emulator, debug build)

- Seeded 4 walks of 40,000 fixes each (a 14.2 MB GPX, so five pieces over the bridge), tapped
  "Export all walks (GPX)": the share sheet opened with the file, which proves the narrowed
  `<cache-path name="share" path="share/" />` still serves it.
- Pulled `cache/share/offlead-walks-2026-10-29.gpx` back: `xmllint --noout` passes, 4 `<trk>`,
  160,000 `<trkpt>`, so the pieces join correctly.
- "Delete all data": `cache/share/` was empty afterwards (PRIV-04).

## Notes

- GPX 1.1 has no `<time>` on `<trk>`; the walk's start is the first point's `<time>` and is also
  written as `<desc>Walk started ...</desc>`. The file's `<metadata><time>` is the export time.
- No elevation is stored, so no `<ele>` is written (the serializer writes it when a point has one).
- A GPX of every walk can be tens of MB, more than the plugin's 24 MB one-call limit, so the web
  side writes it in 3 MB pieces (`ShareFilesPlugin.writeShareFile` got an `append` flag).
