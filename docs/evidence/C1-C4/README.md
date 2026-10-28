# C1-C4: the loops screen at large text (Checkpoint C fixes)

Bugs from the founder's A15 (font scale 1.3, density 480, 1080 x 2340): the loop card cut off
by the half sheet (C1), the first loop not framed (C2), the big credits box (C3) and no way back
to the loop after a pan (C4). All locations here are the London fixtures (Clapham Common).

## What changed

| ID  | Change                                                                                                                                                                                                                                                                                                                                                                      |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1  | `Sheet`: `half` is sized to the measured content (handle + header + card + footer), capped only at the full snap (88%), not at 62%. `LoopCard`: distance and time stay side by side; a measured check drops them from `display-l` to `title` if the row would wrap (they stack only when even that cannot fit, at 200%).                                                    |
| C2  | `WalkMap` frames again whenever its padding changes (sheet snap or resize, credit line wrapping) and adds its own credit line's height to the bottom padding; padding is squeezed (top first) so a tall sheet cannot leave nothing to frame in. `LoopOptions` pads from the sheet's real settled height + 24 px, and from below the status bar and the Back / "i" row.        |
| C3  | `MapCredits` is a 48 px "i" (28 px circle) that opens the same credit line in a panel. It sits top right in the row with Back, so it cannot meet Back or the sheet at any snap. Props are unchanged (`placement`, `label`, `className` are optional additions).                                                                                                             |
| C4  | New `lib/map/RecenterButton` (reusable, MapLibre-free). The loops screen shows it, next to the "i", once the selected loop is no longer inside the map above the sheet and a move has finished; it flies back to the loop.                                                                                                                                                  |

## Screenshots

Browser (Pixel 7 profile at 375 px wide, text scaled with the root font size like
`shell.spec.ts`), light and dark, produced by
`EVIDENCE_TASK=C1-C4 pnpm exec playwright test e2e/loops-text-scale.spec.ts --project=mobile-light --project=mobile-dark`:

- `loops-130-half`, `loops-200-half` (C1, C2): the card whole above Shuffle / Start walk, the loop above the sheet.
- `loops-130-full`, `loops-200-full` (C2): the full snap; the loop is framed again above it.
- `loops-130-credits-open`, `loops-200-credits-open` (C3): the "i" open at the full snap, clear of Back.
- `loops-130-panned`, `loops-200-panned` (C4): after a pan the re-centre button is next to the "i".

Before the fix (360 px, light): `before-130--360px-light.png` and `before-200--360px-light.png`:
the card cut off and the loop hidden behind the sheet and the credit box.

Real Android WebView (emulator `Medium_Phone_API_37.0`, 1080 x 2340 at density 480, `font_scale`
1.3 and 2.0, debug build with `VITE_DEV_PAGES=true` and the app's fake loops; the OpenFreeMap tiles
were served from the London fixtures over CDP because the emulator has no route to the tile host;
taps were `adb input`): `android-130-half`, `android-130-full-credits`, `android-130-panned`,
`android-130-recentred`, `android-200-half`, `android-200-panned`.

On the device at 1.3, measured over CDP (CSS px, 360 x 780): the sheet 192 to 780, the card 352 to
648 whole, the first badge at 566 (the Start button at 704), distance and time on one line
(31.2 px), the loop at y 88 to 168 above the sheet, Back and "i" at 40 to 88 clear of it. After a
swipe along the map the loop is at x -49 to 46, the re-centre button appears at (256, 40), and a
press puts the loop back at x 132 to 228.

## Tests

- Unit: `Sheet` sizing (a card taller than 62% is not cut, the cap is the full share), `framePadding`
  and `fitBoundsTo`, `WalkMap` (frames again on a padding change, once; credit-line height;
  the handle uses the screen's padding), `MapCredits`, `RecenterButton`, `LoopCard` (side by side,
  compact, truly cannot fit), `LoopOptions` (re-centre appears after a pan, flies back, waits for a move).
- e2e `e2e/loops-text-scale.spec.ts`, at 130% and 200% text on 360 x 740: card whole and badges above
  the buttons (130%) or reachable and above them (200%, where the body scrolls); distance and time side
  by side (130%); the loop inside the map above the sheet and clear of Back and the "i" (measured from
  `data-route-box`), again after peek, half and full; the "i" and its panel clear of Back at the full
  snap; the re-centre button after a pan, in the top row, and re-framing when pressed.
  Mutation checks: with the sheet cap put back to 62% the 130% test fails; with the padding re-frame
  removed the snap test fails.

## Known limits

- At 130% the map strip above the half sheet is about 190 px on a 780 px screen (the half sheet is
  now 75% of it), so the loop is small. The "Dog spots aren't mapped here yet" line costs 56 px of
  it; moving it to the full-snap details would give the map more room (a copy decision).
- At 200% the card cannot fit in 88% of a phone: the body scrolls, and the loop is framed in about
  90 px.
- Android's text size scales px font sizes as well as rem, so a `cqi` or `em` container query did not
  see it (the first version of the C1 stat sizing passed in the browser and failed on the emulator);
  the check is measured instead.
