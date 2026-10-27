# T17 evidence: share card renderer and composer

Captured with `EVIDENCE_TASK=T17 PORT=5177 pnpm test:e2e share` (4 projects:
mobile-light, mobile-dark, mobile-reduced-motion, desktop-light), using a
made-up London walk (a smooth generated loop around a London common) and a
synthetic landscape photo (`src/features/share/fixtures/`). Playwright videos
and traces are kept locally, not in git.

Note: the e2e specs open `/dev/share`, which needs T7's `/dev/<name>`
registry. I tested with a local, uncommitted shim in `main.tsx` that does the
same thing; it is not part of the commit.

## The seven outputs (full size, 1080 x 1920; the sticker 1080 x 1240)

| File | What it shows | Fixed after reviewing it |
| --- | --- | --- |
| `card-route-graphic.png` | Route-hero, pine `#14532D` card: white route on a `primary-lip` casing, start dot, 41 min in Nunito 900 at 200px, stats line in Figtree 600, small Teemo placeholder slot, wordmark and date at the top. | None needed. |
| `card-stats-graphic.png` | Stats-hero: 340px time, three stat columns (distance, steps, % green), small route and Teemo slot up top. | First version had the stats low and the route at the bottom; it was reordered so the heavy text sits lower (see photo fix below). Stat columns were crowded at 104px; now 92px. |
| `card-teemo-graphic.png` | Teemo-hero: large dashed "Teemo" placeholder, route in a round badge over its corner, time and stats below. | Route was small in the badge (250px); now 290px. |
| `card-route-photo.png` | Route-hero on the sample photo, DESIGN.md bottom gradient (0 to 70% of `#0C1410`), white route with dark casing, white text. | Added a soft text shadow and a light top scrim so the wordmark and date stay readable on a bright sky. |
| `card-stats-photo.png` | Stats-hero on the photo. | The first version put the stats in the pale mid-sky, where white text was weak. The stats now sit low, on the gradient, and the gradient starts higher (30% of the height). |
| `card-teemo-photo.png` | Teemo-hero on the photo. | The translucent route badge let the slot edge show through; it is now 90% opaque. |
| `sticker.png` | The Instagram sticker: transparent corners (asserted: alpha 0), rounded pine panel, wordmark, route, time, stats, small Teemo slot. No date. | None needed. |

## Composer (screenshots per project)

| File | What it shows | Fixed after reviewing it |
| --- | --- | --- |
| `share-dev--*.png` | The whole `/dev/share` page: composer, refused-photo composer, all seven outputs side by side (the sticker over the photo). Dark is genuinely dark; the cards themselves are identical in light and dark (asserted by the goldens). | The km/mi toggle stretched across the page on desktop; now content-width. |
| `composer-stats--*.png` | Composer on the stats layout, focus ring visible on the preview (it is the keyboard "slider"), layout chips, Graphic/Photo toggle, Save image. | Chips were caught mid-transition in the first capture; the capture now waits 300 ms. |
| `composer-photo--*.png` | Photo style with the user's picked picture; "Change photo" button. | None needed. |
| `composer-photo-refused--*.png` | Photo access refused: no Graphic/Photo toggle and no picker, only the note "No photo access. The graphic card works without one."; layouts and Save image still work. | Same chip-timing fix. |

## Checked by hand at full size

- **Legibility at phone scale.** All text is at least 28 px on a 1080 px card (about 10 px at 375 px wide), and that is only the placeholder "Teemo" label; stat labels are 44 px and the stats line 48 px.
- **Colours and type.** Pine `#14532D`, lip `#0B3A1E`, white, scrim `#0C1410`, outline `#CBD7CF`, all from tokens (asserted by test). Time is Nunito 900, units Nunito 800, stats Figtree 600, as in DESIGN.md section 2 and 8.
- **Nothing clipped.** Content stays between y = 250 and y = 1560, clear of Instagram's top and bottom UI. A 1 h 13 min walk in miles (`longLondonWalk`) shrinks to fit without clipping.
- **Route.** Fitted to its own bounding box, centred in its area, aspect preserved, no stretching.
- **Known limit.** On a very bright, pale photo (my synthetic sky is a worst case), white text relies on the shadow and gradient; it is readable but not high contrast near the top of the stats layout. Real photos vary.

## Tests

- `renderCard.test.ts` (Vitest, recording canvas): formatting, route fitting, the exact set of strings drawn, no coordinates or place names, images only for the user photo, no network or tile code in the source.
- `ShareComposer.test.tsx`: arrows, swipes, chips, photo picker, decode failure, refused path, save.
- `e2e/share-render.spec.ts`: golden PNG comparison of the 6 cards and the sticker (per-channel tolerance 32, up to 1% of pixels may differ; run on all 4 projects), a `fillText`/`drawImage` spy in a real canvas, **zero network requests while rendering**, fonts, tokens.
- `e2e/share.spec.ts`: composer behaviour, download of a 1080 x 1920 PNG, refused path, axe (WCAG 2.2 AA).
- Update goldens on purpose: `UPDATE_GOLDENS=1 pnpm test:e2e share-render --project=desktop-light`.

## Bundle

Shell (`index` chunk) gzip: **96.18 kB**, unchanged: nothing in the shell imports the share code. With dev pages as lazy chunks the renderer is its own chunk, `renderCard`: 9.16 kB raw, **3.87 kB gzip**; `ShareDev` (composer included) 3.49 kB gzip. The composer loads the renderer with `import('./renderCard')`.
