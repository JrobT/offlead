# X0: design review evidence

Screenshots for `docs/audits/design-review.md`. London fixture data only
(Clapham Common); no personal location or walk.

| Path                         | What it shows                                                                                       | Fixed after reviewing it                                                             |
| ---------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `app/<screen>--light.jpg`    | Each app screen or state at 375 px, light                                                           | Walking capture failed first time (clock handling); fixed in the spec                |
| `app/<screen>--dark.jpg`     | The same, dark                                                                                      | Checked each is genuinely dark (lessons, T01)                                        |
| `app/*-200pct--*.jpg`        | 200% text: Home, Loops, Summary, Walks, Stats, Settings, Paywall                                    | -                                                                                    |
| `app/*-locked--*.jpg`        | The free app (fake billing set to `locked`)                                                         | -                                                                                    |
| `app/*-unlocked--*.jpg`      | The unlocked app, where it differs                                                                  | -                                                                                    |
| `app/14-*-tall--*.jpg`       | Settings, Walks, Stats, Home on a 375 x 2000 viewport, to see the whole scrolling screen            | Added: the tabs scroll in their own container, so "full page" shots stopped at 812 px |
| `site/home-<w>-<theme>-NN.jpg` | The brand site, scrolled in viewport steps, at 375 and 1440 px, light and dark                    | First run served the app, not the site; re-run against a build of the brand config   |
| `site/privacy-*`, `terms-*`  | The static legal pages                                                                              | -                                                                                    |
| `capture-app.spec.ts`        | The Playwright spec that made `app/`                                                                | -                                                                                    |
| `capture-site.spec.ts`       | The spec that made `site/`                                                                          | -                                                                                    |

Names: `01` intro, `02` home, `03` loops (`loading`, `partial`, `partial-one`,
`none`, `offline`, `busy`, `error`, `ready`, `second-card`), `04` walking,
`05` summary (and the walk-3 nudge), `06` walks and walk detail, `07` stats,
`08` settings, `09` paywall, `10` privacy and terms, `11` not found, `12`
shared loop, `13` desktop width.

## How they were made

- App: copy `capture-app.spec.ts` to `apps/web/e2e/x0-capture.spec.ts` (the
  imports are written for that place; the copy is not committed), then
  `MAP_LIVE=1 PORT=<vite> pnpm --filter @offlead/web exec playwright test x0-capture --project=mobile-light --workers=1`.
  `X0_ONLY=<regex>` runs a subset. It needs the network (live map tiles).
- Site: `pnpm exec vite build --config vite.brand.config.ts --outDir /tmp/x0-site`,
  then `vite preview --config vite.brand.config.ts --outDir /tmp/x0-site --port 5191`
  (the brand config's dev server serves the app, not the site), then
  `capture-site.spec.ts` the same way.
- The specs write PNGs; they were converted to JPEG (quality 62, 560 px wide, 900 px
  for desktop site shots) with `sips` to keep the folder at about 23 MB.
  Re-running writes PNGs again.

## Not covered

- Walking states other than "recording" (no location yet, paused, off route, way
  home, the end-walk dialog), the loop options panel, the grow panel, pins and
  place dialogs, delete dialogs, the paywall's purchase, restore and error states.
- 130% text; Android-native screens and the emulator (web build in Chromium only).
- Real routes: the walk fixtures draw a rounded blob, so route previews say
  little about real walks.
- The 3D scene (off, `SCENE_ENABLED = false`) and the site with Play live.
- The legal pages were judged by shape, not read.
