# ICONS: app icons, favicon and store graphics

Teemo's head and collar, drawn for the launcher, the browser tab and the Play listing, in the
DESIGN.md brand colours. Replaces the Capacitor default icons and splash, and fixes the favicon 404
in `docs/audits/seo.md`.

![Contact sheet](contact-sheet.png)

## The icon

**Teemo's bust on a mint disc over pine.** His head and collar are the idle pose from
`apps/web/src/ui/teemo/art.ts`, read as data (nothing in `ui/teemo` is touched), on a torso that
ends on the disc's rim. About six shapes show at 16 px: the pine square, the mint disc, the black
head, the white eye, the nose and the green collar.

- **Why a mint disc:** Teemo's coat (`#1B1E1C`) on pine (`#14532D`) is only 1.8:1, so he would be a
  dark smudge on a dark green. Mint (`#86DCA8`, the dark-theme `primary`) behind him is about 10:1,
  and the disc doubles as the Android safe zone (66 dp) and the maskable safe circle.
- **Colours:** only DESIGN.md tokens (`primary` light for the background, `primary` dark for the disc)
  and the `--ol-teemo-*` tokens, which the script reads from `tokens.css`.
- **Small sizes:** at 48 px and under the sheen, brow and smile are dropped (they turn to mush); the
  favicon also uses a tighter crop so the head fills the tile. The 16 px frame is magnified 8x in
  [`favicons.png`](favicons.png).
- **Themed icon (Android 13+):** one shape, tinted by the system: the silhouette with the eye (and
  its pupil), a sliver along the ear and a slit at the collar cut out.

## What was made, and where

| What                                                           | Where                                                                                                                                                                       |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Artwork (shapes, colours, SVG and VectorDrawable emitters)     | `apps/web/scripts/icons/art.mjs`                                                                                                                                            |
| Build script (writes every file below, via headless Chromium)  | `apps/web/scripts/build-icons.mjs` (+ `scripts/icons/png.mjs`, a dependency-free lossless PNG recompressor)                                                                  |
| Contact sheet script                                           | `apps/web/scripts/icons-contact-sheet.mjs`                                                                                                                                  |
| Favicon                                                        | `apps/web/public/favicon.svg`, `favicon.ico` (16, 32, 48)                                                                                                                   |
| Apple touch icon                                               | `apps/web/public/apple-touch-icon.png` (180, full bleed)                                                                                                                    |
| Web manifest                                                   | `apps/web/public/manifest.webmanifest`: `icon-192`, `icon-512`, `icon-maskable-192`, `icon-maskable-512`, `favicon.svg`; `theme_color` and `background_color` `#FFFFFF`        |
| `<link>`s and `theme-color`                                    | `index.html`, `landing/`, `privacy/`, `terms/` (the light and dark `theme-color` metas were already there)                                                                  |
| Adaptive icon (pine background, vector foreground, monochrome) | `android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml` and `ic_launcher_round.xml`, `drawable/ic_launcher_foreground.xml`, `ic_launcher_monochrome.xml`, `values/ic_launcher_background.xml` |
| Legacy icons, square and round, every density                  | `res/mipmap-{mdpi,hdpi,xhdpi,xxhdpi,xxxhdpi}/ic_launcher.png`, `ic_launcher_round.png`                                                                                      |
| Splash (Android 12 `windowSplashScreen`, AndroidX compat below) | `res/drawable/ic_splash.xml`, `values/ol_colors.xml` and `values-night/ol_colors.xml` (`ol_splash_background`: pine, and `bg` dark at night), `values/styles.xml`            |
| Play hi-res icon 512 and feature graphic 1024 x 500            | `docs/play-assets/play-icon-512.png` (25 KB), `feature-graphic-1024x500.png` (67 KB); `tasks/play-release.md` section 12 points at them                                       |
| Guard tests                                                    | `apps/web/src/site/icons.test.ts`                                                                                                                                           |

Removed: the Capacitor default `ic_launcher_foreground.png` (every density), `drawable/ic_launcher_background.xml`
(the teal grid), `drawable-v24/ic_launcher_foreground.xml` and every `splash.png`.

To rebuild: `cd apps/web && node scripts/build-icons.mjs && node scripts/icons-contact-sheet.mjs`.
The output is byte-for-byte the same on a second run.

## Screenshots

All from the files the app uses; the Android sections are drawn from the generated XML's own text
(translate and scale as VectorDrawable defines them), so a mistake in the XML would show.

- [`contact-sheet.png`](contact-sheet.png): everything on one page
- [`android-launcher-light.png`](android-launcher-light.png), [`android-launcher-dark.png`](android-launcher-dark.png):
  the adaptive icon under circle, squircle and rounded-square masks, the themed icon, and a 48 px circle
  (light and dark launcher)
- [`android-legacy-mipmaps.png`](android-legacy-mipmaps.png): every density at real pixels, square and
  round, on light and dark
- [`favicons.png`](favicons.png): the SVG and ICO in a light and a dark browser tab, at 16, 32 and 48 px,
  and the 16 px frame magnified 8x
- [`web-icons.png`](web-icons.png): apple-touch, 192, 512, and the maskable icon with its 80% safe circle
  and a circle mask
- [`android-splash.png`](android-splash.png): the splash, light and dark
- [`play-graphics.png`](play-graphics.png): the 512 icon with Play's mask, and the feature graphic at
  real size

## Checks run

- **Look:** every image above read at its real size, in light and dark. Iterations (scratch, not kept):
  v1 had the wordmark touching the disc and the loop hidden behind it; v2 used a perfect ring, which read
  as a target; v3 (kept) is a wobbling loop with a start dot, the way the map draws a route (white casing,
  `route` line).
- **Web:** dev server on port 5178 (stopped afterwards): `/favicon.ico`, `/favicon.svg`,
  `/manifest.webmanifest`, `/apple-touch-icon.png`, `/icon-512.png` all 200 with the right type. Chromium's
  `Page.getAppManifest` on `/`, `/landing/`, `/privacy/` and `/terms/`: 0 errors, 5 icons, no 4xx responses.
- **CSP:** the production build's `dist/_headers` (T31) served in front of `dist/` from a small script on
  5178: the same four pages, manifest parsed with 0 errors and no CSP violation in the console. Icons need
  only `img-src 'self'`, the manifest `manifest-src 'self'`; neither changed.
- **Android:** `./gradlew :app:assembleDebug` (JDK 21) builds; `aapt2 dump xmltree` shows background,
  foreground and monochrome in the adaptive icon; `aapt2 dump badging` points the application icon at it;
  the APK holds all five legacy densities and no `splash.png`. The Gradle daemon was stopped afterwards.
- **Tests:** `src/site/icons.test.ts` (links on all four pages, files exist, ICO sizes, PNG sizes, manifest
  icons at the sizes they claim, adaptive XML layers, no clip paths, every density, no Capacitor leftovers,
  splash theme, Play asset sizes and the guide's links).

## Not done / follow-ups

- **Not run on a device** (compile only, by brief): the Android 12 splash, the themed icon and the launcher
  masks are checked from the XML and the APK's resource tables, not on a phone or emulator. Open the debug
  APK once on the founder's A15 (and on Android 12+ in dark mode) before the first upload.
- **Splash animation:** a still icon; no animated vector.
- **Notification icon** (`drawable/ic_stat_offlead.xml`, a paw print) is unchanged: a status-bar icon is a
  24 dp silhouette and Teemo's head is too detailed at that size.
- **Deployed site:** `/favicon.ico` returns 200 locally; confirm on `offlead.pages.dev` after the next deploy
  (a Pages site with no `404.html` serves `index.html` for unknown paths, so check the content type).
- **No service worker**, so Chrome will not offer "install" from the manifest; the manifest only gives the
  icons and name to "Add to home screen" and link previews.
- **Copy:** the Play listing's short text and screenshots are still the owner's (`tasks/play-release.md` 12).
- **If Teemo is redrawn** in `art.ts`, re-run the two scripts and look at the sheet; the icon reads his
  head, collar and the names of his parts (the script throws if they change shape).
