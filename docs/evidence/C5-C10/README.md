# C5, C9, C10 evidence

Screenshots are Chromium at 375 px wide (2x), taken against the Vite dev server on port 5175. Text
scale is emulated with a percentage font size on `<html>` (Android scales the root font size the
same way for our rem layout). No real locations are shown; the only start point anywhere is the
placeholder `SW4 0AA`.

## C5: Location switched off

Location off is told apart from a refusal (`GeoError` code `off`), so the copy no longer says "No
problem" as if the user declined. The screens below were captured with the web geolocation
provider temporarily forced to report `off` (a browser cannot report this by itself) and the
Android check forced on; both temporary changes were reverted before commit. The real native call
(`OffleadNative.openLocationSettings`) is compile-checked only, not run on a device.

- `C5-location-off-light-375.png`, `C5-location-off-dark-375.png`: copy, "Open location settings"
  button and the postcode field as fallback.
- `C5-location-off-130-375.png`: the same at 130% text.
- `C5-location-off-web-no-button-375.png`: on the web there is no settings screen to open, so only
  the copy and the postcode field show.

## C9: /dev pages and safe-area insets

`/dev/*` now sits in `app/dev/DevLayout.tsx`: the page background runs under the system bars and
the content scrolls between the top and bottom insets. The captures simulate a 32 px status bar and
a 48 px navigation bar by setting `--safe-area-inset-top/bottom`.

- `C9-dev-index-light-375.png`, `C9-dev-ui-dark-375.png`.

## C10: goal heading at larger text

Below 480 px wide the greeting uses `text-title` (24 px) instead of `text-display-l` (32 px), with
`text-balance`. Measured heading lines at 360 and 412 px wide: 100% text 2 lines, 130% 2 lines
(was 3), 200% 3 lines (was 4). All chips stay inside the first screen; asserted by e2e at 130% and
200% (`e2e/goal.spec.ts`).

- `C10-goal-100-light-375.png`, `C10-goal-130-light-375.png`, `C10-goal-130-dark-375.png`,
  `C10-goal-200-light-375.png`, `C10-goal-200-dark-375.png`.
