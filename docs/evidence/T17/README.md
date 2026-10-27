# T17 evidence: share card renderer and composer

Captured with `EVIDENCE_TASK=T17 PORT=5177 pnpm test:e2e` (4 projects: mobile-light,
mobile-dark, mobile-reduced-motion, desktop-light), using a made-up London walk
(a smooth generated loop around a London common) and two synthetic landscape
photos (day and night) in `apps/web/src/features/share/fixtures/`. Videos and
traces are kept locally, not in git. Reduced-motion screenshots look the same as
mobile-light, so they add no files.

Note: the e2e specs open `/dev/share` (file `src/dev/Share.tsx`), which needs
T7's `/dev/<name>` registry. T7 was not on `main` when I finished, so I tested
with a local, uncommitted shim in `main.tsx` that does the same thing.

## Review round 2 (coordinator's list): what changed

| # | Change |
| --- | --- |
| 1 | `ShareDev.tsx` renamed to `Share.tsx` (served at `/dev/share`). |
| 2 | Goldens are 540 x 960 (sticker 540 x 480); both sides are downscaled before comparing (per-channel 40, 1.5% of pixels); golden tests run in `desktop-light` only. No Docker on this Mac, so a manual workflow `.github/workflows/update-share-goldens.yml` renders the goldens on ubuntu and uploads them as an artifact. **The committed goldens were rendered on macOS; the first CI run may need them replaced from that artifact.** |
| 3 | Photos decode with `{ imageOrientation: 'from-image', resizeHeight: 1920, resizeQuality: 'high' }` (`decodePhoto.ts`). Test: an EXIF Orientation 6 fixture comes out upright, 960 x 1920, red half on top. |
| 4 | The first and last 200 m of the route are trimmed on every card and sticker, and there is no start dot. `privacyTrimMeters` (default 200) is an option on `renderCard`, `renderSticker` and the composer. Routes shorter than 800 m lose a quarter at each end instead. Tested: exact trim length, no point within 200 m of either end, the drawn polyline is the trimmed one, no start arc. |
| 5 | Date is solid white, 40 px, 600. New tokens `--ol-share-scrim-top` and `--ol-share-scrim-top-alpha`: a 65% scrim fading over the top 450 px, under the wordmark and date. |
| 6 | The small Teemo slot is bottom-right (right edge 990 px) on Route and Stats. Only Teemo-hero differs. |
| 7 | Graphic cards and the stats-hero are centred in the 250 to 1620 px safe area (photo Route and Teemo layouts keep the wordmark near the top and the text low, on the gradient). |
| 8 | Teemo-hero route badge is 340 px and clear of the tile. |
| 9 | Stats line is 56 px (tested). Stats-hero keeps the three columns, with 52 px labels. |
| 10 | The sticker is now a transparent PNG with no panel: white route (dark casing and glow), time, stats, wordmark and the small Teemo slot, each with a dark shadow. 1080 x 960. Tested: more than 55% of pixels are fully transparent. |
| 11 | Font loading: 2 s timeout, try/catch, then `document.fonts.check()`; the fallback stacks draw if the faces are not ready. New string "Couldn't draw the card. Try again." for a failed draw (apart from a failed save). |
| 12 | Save is disabled in the photo style until there is a photo, exports the preview canvas as it is, and names the file with the local date (not UTC). |
| 13 | A picker that is closed with no photo chosen, or that errors, turns the composer to the graphic-only path and calls `onPhotoAccessChange('refused')`. `photoAccess` is owned by whoever mounts the composer (T15's summary, and T18's native layer on Android): see the prop's comment. |
| 14 | The slider is named "Card preview" and described by the card's numbers; the chip group is "Card layouts"; swipes use `setPointerCapture`. |
| 15 | Evidence trimmed: no full-size card PNGs or reduced-motion duplicates; `share-dev` and `composer-*` are JPEG q80. The goldens (`apps/web/e2e/share-goldens/*.png`) are the committed card images. |
| 16 | `tasks/plan.md` verification line now says `pnpm test:e2e share-render`. |

## Files

| File | What it shows | Fixed after reviewing it |
| --- | --- | --- |
| `sticker-on-light.jpg` | The transparent sticker placed over the light sample photo, at 80% width. | The first version had a heavy halo round the time; the shadow blur is now capped at 20 px. Still weakest on a very pale sky ("offlead" is small), readable. |
| `sticker-on-dark.jpg` | The sticker over the night photo. | None needed. |
| `share-dev--*.jpg` | The whole `/dev/share` page: composer, refused-photo composer, all outputs (the two stickers over a light and a dark photo). | None needed. |
| `composer-stats--*.jpg` | Composer on the stats layout with the keyboard focus ring on the preview, layout chips, style toggle, Save image. | Waits 300 ms so chips are not caught mid-transition. |
| `composer-photo--*.jpg` | Photo style with a picked photo; "Change photo". | None needed. |
| `composer-photo-refused--*.jpg` | Graphic-only path: no toggle and no picker, only the note; layouts and Save image still work. | None needed. |
| Goldens `e2e/share-goldens/{route,stats,teemo}-{graphic,photo}.png`, `sticker.png` | The seven outputs at 540 x 960 (sticker 540 x 480). | Reviewed at full size (1080 x 1920) and at 360 px wide before committing; the date, wordmark and stats read at 360 px on both styles. |

## Checked by hand at full size and at 360 px

- **Legibility.** All text is at least 28 px on a 1080 px card (the "Teemo" placeholder label); stats are 56 px, trio labels 52 px, the date 40 px, solid white. At 360 px wide everything except the placeholder label reads easily.
- **Colours and type.** Pine `#14532D`, lip `#0B3A1E`, white, scrims `#0C1410`, outline `#CBD7CF`, all from tokens (asserted). Time Nunito 900, units Nunito 800, stats Figtree 600.
- **Nothing clipped.** Content stays inside the 250 to 1620 px safe area; a 1 h 13 min walk in miles shrinks to fit.
- **Route.** Trimmed, then fitted to its own bounding box, centred, aspect kept; the open ends are deliberate.
- **Known limit.** On a very pale photo the white text relies on the shadow and gradient, and the stats-hero puts the time mid-card.

## Tests

- `renderCard.test.ts`, `ShareComposer.test.tsx` (Vitest): formatting, route fit and trim, what is drawn, fonts timing out, composer behaviour.
- `e2e/share-render.spec.ts`: goldens (desktop-light), allowed fields and images, transparent sticker, zero network requests while rendering, fonts, tokens, EXIF orientation.
- `e2e/share.spec.ts`: composer behaviour, download of a 1080 x 1920 PNG, refused and cancelled picker, axe (WCAG 2.2 AA).
- Update goldens: run the "Update share goldens" Action and commit its artifact (or `UPDATE_GOLDENS=1 pnpm test:e2e share-render --project=desktop-light` for a local look).

## Bundle

The shell is unchanged: nothing in it imports the share code. The renderer is its own lazy chunk, loaded by `import('./renderCard')` the first time the composer draws.
