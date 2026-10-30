# T34: first-run intro and a fuller Walk screen

Plan §3, "First impressions". Design first in SPEC J1 step 1 and §9 (screen table and flow),
and DESIGN.md §7 ("Illustrated map", Teemo placement) and §9 ("First-run intro and the fuller
Walk screen", copy marked for founder sign-off).

Captured with `EVIDENCE_TASK=T34 PORT=5174 pnpm exec playwright test e2e/onboarding.spec.ts`
(mobile-light and mobile-dark, Pixel 7 at 412 px unless the name says a width; text sizes set
with the root font size, as in `loops-text-scale.spec.ts`). Animations are finished before each
picture (`document.getAnimations()`), so the loop is drawn in full. Each row is one state in
both themes: `<name>--mobile-light.png` and `<name>--mobile-dark.png`.

| File (both themes)          | What it shows                                                                                                                         | Fixed after review                                                                                                                                                                    |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `intro-1-what`              | Intro step 1: dots (1 of 3), Skip, Teemo on the illustrated map with the berry loop, water and bin pins; "Walks that fit your morning" | The Next button floated mid-screen under a capped map: buttons are now pinned to the bottom (`mt-auto`). A 440 px map cropped the loop and pin at the right edge: capped at 360 px. |
| `intro-2-privacy`           | Step 2: the ~500 m grid, one square outlined in accent, the walker's dot inside it; the decision 67 privacy line                      | The dot's halo was a 18% route fill that turned grey-brown on the park: now a 2 px ring. Grid lines lowered to 18% so they read as a hint.                                            |
| `intro-3-location`          | Step 3: the location explainer as an h1, the position dot, "Use my location" / "Type a postcode instead" at the bottom                | The dot sat on the wood patch: moved into open park.                                                                                                                                  |
| `home-after-intro-postcode` | Walk after "Type a postcode instead": a chip opens the postcode field at once (no second location ask); the map shrinks to make room  | —                                                                                                                                                                                     |
| `home-return`               | A return visit: Walk at once, Teemo on the map (360 px cap), greeting, toggle, full-width chips, the privacy line with a lock icon     | The first version left ~70 px of space at the bottom on a Pixel 7; accepted (the map's cap keeps the drawing uncropped).                                                              |
| `home-explainer`            | Walk after a chip with location not yet asked: the explainer replaces the privacy line; the map gives up its height                   | —                                                                                                                                                                                     |
| `intro-1-text-130-375`      | Intro step 1 at 130% text, 375 px                                                                                                     | —                                                                                                                                                                                     |
| `intro-1-text-200-375`      | Intro step 1 at 200% text, 375 px: the screen scrolls; Skip stays at the top                                                          | —                                                                                                                                                                                     |
| `intro-1-text-200-320`      | Intro step 1 at 200% text, 320 × 568                                                                                                  | —                                                                                                                                                                                     |
| `intro-3-text-130-375`      | Step 3 at 130%, scrolled to its buttons                                                                                               | The step slid in from 24 px to the right and the scroller scrolled sideways for 300 ms: `overflow-x-hidden` on the intro's `main`.                                                    |
| `intro-3-text-200-375`      | Step 3 at 200%, scrolled to its buttons                                                                                               | —                                                                                                                                                                                     |
| `intro-3-text-200-320`      | Step 3 at 200%, 320 px: both buttons whole and reachable                                                                              | —                                                                                                                                                                                     |
| `home-text-130-375`         | Walk at 130%: the chips wrap (3 + Custom on its own row, full width)                                                                  | —                                                                                                                                                                                     |
| `home-text-200-375`         | Walk at 200%: the map at its 176 px minimum, the greeting on 3 lines; the chips are below the fold and reached by scrolling           | Open question below.                                                                                                                                                                  |
| `home-text-200-320`         | Walk at 200%, 320 × 568                                                                                                               | Open question below.                                                                                                                                                                  |

**Checks run** (all in `e2e/onboarding.spec.ts`): the first visit opens `/welcome` with no tab
bar; each step's heading takes focus; axe has no violations on all three steps, on a return
visit's Walk and on Walk with the explainer, in light and dark; "Type a postcode instead" sets
the flag and a chip then opens the postcode field; a reload opens Walk; Skip works and never
comes back; "Use my location" (granted) lands on Walk and a chip goes straight to loops; at 130%
and 200% text (375 px) and 200% at 320 px nothing is wider than the screen and every control
can be scrolled to and used. `goal.spec.ts` (old Walk tests, light and dark with axe) still
passes on the new layout.

**Open question for the founder:** at 200% text on a small phone the map keeps its 176 px
minimum, so the chips start below the fold (the old layout's 120 px Teemo had the same issue,
a little less). Hiding the map when the text is that large is a small follow-up if wanted.
