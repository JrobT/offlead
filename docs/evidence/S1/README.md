# S1: the walk summary is the share card

The summary now leads with the live story card (the renderer's own 1080 × 1920
canvas, scaled), swipeable between its 3 layouts with dots, with a heart and
"Add a photo" on it, achievement chips under it, one primary "Share to stories"
and "Save image", and a close (X) at the top. SPEC J3/F6/F7 (decision 72) and
DESIGN §5, §8 ("The summary is the card") and §9 were updated first.

Screenshots come from `EVIDENCE_TASK=S1 PORT=5175 pnpm test:e2e e2e/j3-summary.spec.ts`
(Pixel 7, 412 × 915, unless the name says 375). The fixture is a synthetic walk round a
made-up loop near Clapham Common (London).

| File | What it shows | Fixed after review |
| --- | --- | --- |
| `summary--mobile-light.png`, `summary--mobile-dark.png` | The settled summary: header, route card, dots, chips ("First walk", "3 new parks"), stats line, Share to stories, Save image | The first shot still had confetti over it: shots now wait for the confetti to land |
| `summary-mid-draw-in--mobile-light.png` | A frame of the draw-in on a paused clock: the route has only begun, the numbers read 33 min, 2.3 km, 3,217 steps, 62% green on the way up | — |
| `summary-reduced-motion--mobile-reduced-motion.png` | Reduced motion: no confetti, Teemo still, the card whole at once | — |
| `summary-375-text-130--mobile-light.png`, `summary-375-text-200--mobile-light.png` | 375 px at 130% and 200% text: no sideways scroll; the heart and the photo pill stay inside the card (asserted) | At 200% the heading and line squeezed into a narrow column beside Teemo (four lines of "41 minutes, …"): the words now keep 12rem and wrap under him |
| `summary-layout-stats--*.png`, `summary-layout-teemo--*.png` | The stats and Teemo layouts after tapping their dots; the current dot is the long pill | The first capture showed the route card with the Teemo dot: Playwright's full-page capture sends the scroller back to its first card, so these are viewport shots (lessons) |
| `summary-photo--*.png` | A photo behind the card, with "Change photo" and the remove (X) pill | — |
| `save-anyway--mobile-light.png` | A 3-minute walk after the heart: the "Save anyway?" panel under the dots | — |
| `summary-draw-in-layouts-photo.gif` (1.4 MB) | Real time: the draw-in, the chips popping in, the dots moving between layouts, a photo added | — |
| `bundle-before.txt`, `bundle-after.txt` | `BUNDLE_REPORT=1` before and after | — |

## Numbers

- **First-load JS:** 145.6 KB → 146.0 KB gzip (budget 150). No shell code changed; the
  +0.4 KB is Rollup re-splitting react-aria's shared modules (a `VisuallyHidden` chunk),
  since the summary chunk now uses `ToggleButton`. The summary chunk is 16.1 KB (it now
  holds the card, its controls and the chips; it was 4.0 + 2.6 KB for the screen and the
  composer opened on tap).
- **Renderer output:** unchanged. Every card (3 layouts × 2 styles) and the sticker hash
  identically before and after the refactor (pixels read back from the canvas,
  a one-off script against `/dev/share`). No golden update is needed.
- **Render cost** (`/dev/share`, Chromium on the M-series Mac; median): a whole card
  1.0 ms, the draw-in's plate 1.5 ms once, one draw-in frame 0.9 ms; at 4× CPU throttling
  4.3 ms, 4.7 ms and 3.4 ms. Each layout is rendered once per look (style, photo, data):
  the shown one first, the other two when the phone is idle; Share and Save export the
  canvas on screen. Not measured on the A15.
- **e2e:** `j3-summary`, `j3-share`, `share`, `share-render`, `j4-walks`, `j3-report`
  pass with `--workers=3` in every project that runs them; `j3-summary` also passes with
  `CI=1` and 4× CDP CPU throttling (54 s for 13 tests). The `a11y-audit` summary states
  and the J1–J3 keyboard journey ran (`A11Y_AUDIT=1`): no axe violations at 100%/200%,
  light/dark, reduced motion, 320 px; tab order Close → card → heart → Add a photo → dots →
  Share to stories → Save image.

## Chips (SPEC F6)

At most 3, in this order, from Dexie only, shown only when true:

1. **First walk:** no other finished walk on the phone started before this one, and no
   park was first seen before it.
2. **N new parks:** the walk's `newParks` (first visit by this install), "1 new park" /
   "3 new parks".
3. **Longest walk this month:** at least one other finished walk in the same local
   calendar month, and this one is longer than each at the card's precision (0.1 km).
4. **Greenest walk this week:** green share measured (not 0), at least one other walk in
   the same Monday–Sunday week with a measured share, and this one greener in whole percent.

The walks are read after the card starts drawing (one indexed `startedAt` range); the chips
arrive once the numbers have counted up.
