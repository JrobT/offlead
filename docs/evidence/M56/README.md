# M56: motion pass, loops screen and map pins (M5), home and intro (M6), the place drop (M8)

Level "more", on M0's tokens (DESIGN.md §5, whose M5, M6 and M8 entries now say what was built).
The frames come from `EVIDENCE_TASK=M56 pnpm test:e2e e2e/loops-arrival.spec.ts` at 375 px, plus
a one-off script (not committed) for the dark, 130% and 200% frames and the GIF. Frames
mid-animation are held: `freezeAt` for the home map, and a MutationObserver that pauses the swap
the moment its still copy is put in (it starts when the new loops land, between two Playwright
calls). London only (Clapham Common, Wimbledon Park on the fake loops hook).

## What moves

| Where | What | Token | Reduced motion |
| --- | --- | --- | --- |
| Loops sheet | Cards arrive 0 / 40 / 80 ms apart, fading in and rising 8 px | `dur-base`, `spring-enter`, `stagger` | fade over `dur-reduced`, together |
| Loop card badges | Green share, off-lead, dog spots pop in from 0.8, 120 ms after their card, 40 ms apart | `spring-pop`, `dur-instant` | come with the card |
| Shuffle, loading to loops | The old content (a still copy laid over the new, out of the layout, `inert`, `aria-hidden`, no ids or test ids) fades into a 4 px blur; the new fades in out of it | `dur-quick` out, `dur-base` in, `blur` | crossfade over `dur-reduced`, no blur |
| Carousel dots, intro step dots | The current dot widens 8 to 24 px inside its 48 px button | `spring-glide` | changes at once |
| Map, dog pins | The layer fades up on `icon-opacity` once its first tiles are in; later tiles use MapLibre's symbol fade | 250 ms (`dur-base`) | 150 ms (`dur-reduced`) |
| Map, a place just dropped | Falls 12 px and lands on spring-pop (a little past its spot, then on it), fading in | `spring-pop` read from its CSS token, `dur-instant` | appears |
| Home map | The loop draws (1.6 s), then its pins pop in from 0.5, 40 ms apart, each about its own middle | `dur-route`, `spring-pop` | loop and pins there at once |
| Intro | A step slides 24 px in and fades | `dur-screen`, `ease-out` | fade over `dur-reduced` |

Teemo's idle is unchanged.

## Files

| File | What it shows | Fixed after looking |
| --- | --- | --- |
| `shuffle-mid-swap-100ms--mobile-light.png`, `--dark.png` | 100 ms into a Shuffle: the old card (Clapham Common) half gone into the blur, the new one (Wimbledon Park) coming out of it, in the same place; the sheet's height and snap as before | — |
| `shuffle-mid-swap-100ms--text-130.png`, `--text-200.png` | The same at 130% and 200% text | At 130% the old cards were 29 px taller than the new: the copy, clipped with a 4 px `overflow-clip-margin`, still made the sheet's body scrollable for 200 ms (that margin counts as overflow). Now `overflow-y: clip` with no margin; the script checks the body's scrolling and tab stop are the same before, during and after the swap at all three sizes |
| `shuffle-settled--{dark,text-130,text-200}.png` | After it: the new loops at rest, the map framed on the first | — |
| `loading-to-loops-120ms--{dark,text-130,text-200}.png` | 120 ms after the loops land: the cards in, Teemo's still copy all but gone (faint, centre), the badges about to pop | — |
| `dots-mid-morph-60ms--mobile-light.png` | 60 ms after tapping the second dot: the first narrowing, the second widening | — |
| `home-loop-drawing-800ms--mobile-light.png` | The home map 800 ms in: the loop half drawn, no pins yet | — |
| `home-pins-popping-1660ms--mobile-light.png` | 1660 ms in: the loop drawn, the water pin nearly at rest, the bin pin still small | — |
| `home-reduced--mobile-reduced-motion.png` | Reduced motion: the loop and pins there at once | — |
| `loops-land-shuffle-dots-quarter-speed.gif` | The sheet as loops land, a Shuffle, then a dot tapped; a quarter of real speed (CDP `Animation.setPlaybackRate`: CSS and Web Animations only, so the map runs at full speed), 0.4 MB | The first encode was 4.4 MB: cropped to the sheet, 320 px, 5 fps |
| `bundle-before.txt`, `bundle-after.txt` | First-load JS by chunk at `61a7576` and on this branch | — |

The dog pins' fade and the place drop are MapLibre paint on a WebGL canvas, so no frame was held
for them: `pinsLayer.test.ts` checks the layer starts at 0 with a 250 ms transition (150 reduced)
and goes to 1 once its tiles are in, again after a style swap; `placesLayer.test.ts` plays the
drop on a manual frame clock (−12 px, past its spot at the peak, 0, then the main layer);
`loops-arrival.spec.ts` records every value the drop writes in the real app (starts at −12, goes
past 0, ends at 0, "landed", and the map counts one place).

## Numbers

- First-load JS: **145.6 KB gzip before, 145.8 KB after** (+0.2 KB: the home map's stagger from
  the token module). The loops screen's motion is in its lazy chunk (`LoopOptions` 25.1 to 25.9
  KB with `SwapIn`), the drop in the map's (`WalkMap` +0.9 KB). No Motion anywhere new: CSS and
  Web Animations, and MapLibre's own paint.
- No new dependency.

## Tests

- Unit: `SwapIn.test.tsx` (no motion for the same key; the still copy, stripped and hidden, its
  scroll kept; the two animations and their tokens; reduced motion; a swap during a swap;
  unmount), `LoopCarousel.motion.test.tsx` (stagger delays, badge order, the dot's transition),
  `pinsLayer.test.ts` (the fade, reduced, after a style swap, "ready" only after the fade),
  `placesLayer.test.ts` (the drop, overshoot, landing, never for loaded or renamed places or
  under reduced motion, style swap and dispose mid-drop, taps on a landing pin),
  `motion.test.ts` (`easingFrom` on `linear()` stops, the real `--ol-spring-pop` token,
  `cubic-bezier`).
- e2e `loops-arrival.spec.ts` (two tests, one map load each, mobile-light only): computed
  animations and delays of cards and badges; the swap held mid-way (opacity, blur, three cards
  answering, the copy hidden, the sheet's snap kept, the new loop framed); the dot mid-morph and
  at rest (8/24/8); the place drop's recorded values; reduced motion (a crossfade without blur,
  cards fading together, no badge pop); the home map's pin delays, `fill-box`, mid-draw and
  mid-pop frames, and reduced motion. Named so the dark and reduced projects' `motion.spec`
  pattern doesn't repeat it.
- Re-run with `--workers=3`: `j1-find-loop`, `loops-by-square`, `loops-text-scale`, `pins`,
  `loop-options`, `access-land`, `places`, `goal`, `onboarding`, `map`, `t37-loop-link`,
  `motion`, `loops-arrival`: 118 passed, none failed (the rest are other projects' skips). (A first run on a machine at load 55, with other
  builders' suites running, timed out two `access-land` and two `map`/`pins` loads waiting for
  `data-map-loaded`; they pass on a re-run at normal load.)
- `CI=1` with 18 busy loops: `loops-arrival` ×4, 8/8 (after one fix: see lessons).

Not checked here: the A15 (no device in this phase). What would cost frames there is CSS
transforms and opacity (compositor), a 250 ms paint transition once per style, and ~18
`setPaintProperty` calls on a one-pin layer per drop; the swap's blur runs on the sheet, not over
the map.
