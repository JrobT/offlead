# D67 walking: to and from a loop that starts away, and the way home on a free walk

Decision 67 starts each loop at its point nearest the walker, which can be a few hundred metres
from where they stand. This closes four gaps that follow from that:

1. **No warning on the walk out to the loop or back from it.** Out: the recorder feeds its
   off-route detector only once the walker has joined the loop (progress leaves `locating`); this
   was already so, and is now tested. Back: once the loop is done (core `loopDone`: within its last
   100 m, at most 20% of the loop; progress holds as the walker leaves it), the walking screen shows
   no "Back this way", no haptic and no way-home offer (`features/walking/offRouteShown.ts`). Auto-end
   still fires within 30 m of where the walk began. Leaving the loop part way round still warns.
2. **The walker on the loops map:** the walking map's position dot, and a faint dashed `route` line
   to the selected loop's start when that is more than 150 m away. The map frames both.
3. **"Way home" on a free walk:** a quiet button under Pause and End walk, from 100 m from the start
   (hidden again within 60 m). It shows the walker's own track back, reversed and joined where it
   first passed them, and reads "Hide the way home" while shown.
4. **Text size:** the card's "Starts 220 m away" line and the new button and card at 130% and 200%.

Captured with
`EVIDENCE_TASK=D67-walking PORT=5174 pnpm exec playwright test e2e/d67-walking.spec.ts --project=mobile-light`
at 375 × 812 px; the dark pictures switch the theme with `emulateMedia` in the same tests. London
fixtures only (Clapham Common): a stubbed `POST /loops`, a hand-made 1.2 km loop, and the summary
fixtures' free-walk draft. 7 tests, all passing.

| File | What it shows | Fixed after review |
| --- | --- | --- |
| `loops-walker-light--mobile-light.png` | Loops map: the loop (start dot on its east side), the walker's position dot 220 m east, and the dashed connector between them; both framed above the sheet. Card: "Starts 220 m away". | Nothing to fix. The dot sits near the right edge but inside the 32 px frame padding. The pale strip on the left is outside the e2e tile fixtures, not the app. |
| `loops-walker-dark--mobile-light.png` | The same in the dark theme: dark `route` pink on the dark map, the connector follows the theme. | none |
| `loops-walker-130pct--mobile-light.png` | 130% text: the card is whole in the half sheet, "Starts 220 m away" on one line under the name. | none |
| `loops-walker-200pct--mobile-light.png` | 200% text: the sheet body scrolls (as for the badges, C1-C4); scrolled to it, "Starts 220 m away" wraps to two lines, whole, above Shuffle and Start walk. | The first run failed: the line was below the fold of the scrolling body. That is the existing 200% design, so the test now scrolls to it and checks it is whole and above the buttons. |
| `walk-out-to-loop-light--mobile-light.png` | 70 s into the walk out to a loop that starts 250 m away: "Finding the loop…", no off-route card. | none |
| `walk-back-home-light--mobile-light.png` | After the loop, half way back to the start (well over 40 m off the loop, the detector says off route): 100% of the loop, no "Back this way". | none |
| `walk-back-home-dark--mobile-light.png` | The same in the dark theme. | none |
| `free-walk-way-home-button-light--mobile-light.png` | A resumed free walk 1 km from its start: the quiet "Way home" under Pause and End walk. | First capture had a blank map: the shot was taken on a paused fake clock before the tiles drew. The test now lets the map settle first. |
| `free-walk-way-home-light--mobile-light.png` | After "Way home": "Heading home", "It goes back the way you came.", "1.4 km to the start, about 20 min. We’re still recording.", the way back drawn from the dot; the button reads "Hide the way home" and keeps focus. | Zoomed out two steps to show more of the way. |
| `free-walk-way-home-dark--mobile-light.png` | The same in the dark theme (axe clean here). | none |
| `free-walk-way-home-130pct--mobile-light.png` | 130% text: card, numbers, Pause, End walk and "Hide the way home" all whole. | Blank map as above; fixed the same way. |
| `free-walk-way-home-200pct--mobile-light.png` | 200% text: the card scrolls inside the strip of map (the T26 B2 rule), Pause and End walk are what a tap hits, the button text fits on one line. | none |

Checks in the spec besides the pictures: the connector is set only for the loop that starts away
and the framed box reaches the walker; on the walk out and back no off-route card ever appears
(checked every 10 s of page time) and the walk ends itself at home; the free-walk way home sends
no request; at 130% and 200% nothing scrolls sideways.

Unit tests: `packages/core/src/progress.test.ts` (`loopDone` along a walk with a 250 m stem),
`packages/core/src/wayHome.test.ts` (a free walk's way joins the track where it passed the walker),
`apps/web/src/features/walking/offRouteShown.test.ts` (the real `WalkRecorder` on a synthetic walk,
with GPS noise, spikes and jumps, out 250 m, round the loop and back: nothing shown, and the raw
detector does go off route on the way back; leaving half way round still warns),
`ActiveWalk.test.tsx` (the free-walk button, its hysteresis and toggle), `LoopOptions.test.tsx`
and `routeLayer.test.ts` (the dot, the connector and its framing).
