# V1: website mock-up and the first Play frames (for the owner's review)

This is the V1 step of "Website redesign" and P3 of "Play screenshots, second
round" in `tasks/plan.md`. It is built from the vision in `tasks/site-vision.md`.
It is a working prototype, not production code. Nothing here is deployed, and
nothing in `apps/web/brand/` has changed.

## How to look at it

- **Open the mock-up:**
  - Serve this folder: `python3 -m http.server 5190 --directory docs/evidence/V1`,
    or use `v1-mockup` in `.claude/launch.json`.
  - Then open `http://localhost:5190/mockup/`.
  - The yellow bar at the bottom left switches the theme, the headline font,
    and whether Teemo walks the loop. The bar is a review tool, not part of
    the design.
  - URL parameters do the same: `?theme=light|dark`, `?font=figtree|nunito`,
    `?walker=off`.
- **Hero in motion:** `hero-motion-light.mp4` and `hero-motion-dark.mp4`,
  20 s each, git-ignored. They show:
  - the loop drawing in;
  - the pointer lighting the map;
  - the 60, 20 and 40 min chips redrawing the loop;
  - the scroll into "How it works".
- **Play frames:** `play-frames/0N-<theme>.webp` at 1080 × 1920. Render one with
  `mockup/play-frames.html?frame=1|2|3&theme=light|dark&font=figtree|nunito`.

## Files

### `screens/`: stills from the mock-up

1440 × 900 desktop and 390 × 844 phone (at 2×). Motion is paused for the stills,
and Teemo waits part-way round the loop.

| File                                     | What it shows                                                                                                                       | Fixed after review                                                                                             |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `desktop-light-hero`, `desktop-dark-hero` | The full-screen living map with the navbar, a 128 px headline, chips, the Play button, the real 2.9 km loop and Teemo on it          | The headline ran into the Common, so the map is framed further right. A spur and a self-crossing loop were re-routed. |
| `desktop-*-how-900`                      | "How it works" pinned: a big phone with the step list and a progress bar                                                             | —                                                                                                              |
| `desktop-*-features-300`, `-1000`        | The features grid, with app screens at about 1.1 to 1.3 times phone size, placed differently per card                                | Screens were shown at twice phone size and cut off text. The tall first card was empty.                    |
| `desktop-*-share`                        | A full-bleed green field with three summary and share screens fanned out                                                             | —                                                                                                              |
| `desktop-*-privacy`                      | The big-type privacy statement and three facts                                                                                       | —                                                                                                              |
| `desktop-*-pricing`                      | Free and Offlead Unlock side by side                                                                                                 | —                                                                                                              |
| `desktop-*-finale`                       | The map at dusk, Teemo on his mint disc, "Free to download.", the Play button and a QR placeholder                                    | The 60 min loop crossed the headline, so the finale shows the map only. The Teemo SVG was broken as an `<img>`.        |
| `desktop-*-footer-200`                   | A solid footer at the bottom with an oversized wordmark and **no email**                                                             | —                                                                                                              |
| `phone-*-hero`, `-how-900`, `-features-700`, `-share`, `-footer-300` | The same page at 390 px wide                                                                                                           | Feature screens floated far below their text on phones, so they now flow under it.                                         |
| `nunito-light-hero`, `nunito-dark-hero`, `nunito-light-privacy` | The same, with Nunito 800 headlines instead of Figtree 700 (`site-vision.md` §7, question 2)                                   | —                                                                                                              |

### `play-frames/`: Play frames 1 to 3

| File                              | Frame                                                                                                    |
| --------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `01-light.webp`, `01-dark.webp`   | "Walks that fit your time.": Home in front, the loops map behind                                          |
| `02-light.webp`, `02-dark.webp`   | "Three green loops.": the loops screen, with a second loop behind                                         |
| `03-light.webp`, `03-dark.webp`   | "See where dogs can run.": a loop card with a magnified "63% green · Off-lead likely · Estimate" callout, and an Unlock tag |
| `01-light-nunito.webp`, `02-dark-nunito.webp` | Frames 1 and 2 with Nunito captions                                                          |

Each frame is a colour field with the living map faded behind it, a caption of
2 to 5 words, one line under it, and one or two large phones with real bare
screens from `apps/web/brand/assets/<theme>/`.

### `mockup/` and `tools/`

| Path     | Contents                                                                                                                       |
| -------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `mockup/` | `index.html` (the page and its CSS), `page.js` (theme, reveals, the pinned scene, the chips), `hero.js` (the WebGL2 living map) and `play-frames.html` |
| `mockup/assets/` | The baked map, the three loops, real screens, fonts and Teemo art                                                       |
| `tools/` | The throwaway scripts that made the assets and stills (described below). They find the repo's packages from their own folder; output folders are passed as arguments. Run them with `node` from the repo root. |

The scripts in `tools/`:

- `decode-tiles.mjs`: decodes six OpenFreeMap z14 tiles over Clapham Common.
- `route-loops.mjs`: routes three loops on the Common's footpaths with
  Dijkstra. It prefers loops of the right length that never repeat a path,
  never cross themselves and are fairly round.
- `bake-mask.html`: draws the R green, G water, B built mask.
- `teemo-art.mjs`: makes Teemo's mint disc and sitting pose from
  `scripts/icons/art.mjs`.
- `shoot.mjs`, `frames.mjs`, `record.mjs`: take the stills, frames and clips.

## What the mock-up does, per the vision

- **Navbar:** fixed, with four anchors and the Play button. Transparent over the
  hero, then a blurred bar. At 375 px: the wordmark, the Play button and a menu
  that opens a full-screen overlay.
- **Hero (100svh):** one raw WebGL2 fragment shader (no three.js). It draws a
  baked mask of Clapham Common from OpenStreetMap data via OpenFreeMap: soft
  greens and water, faint built texture, slowly drifting contour lines, a light
  under the pointer, grain, and fades on the text side and the bottom edge. On
  top, SVG draws the Common's footpaths and a real loop in `route` berry. The
  loop draws in with expo-out. The 20, 40 and 60 min chips redraw it (1.4, 2.9
  and 3.5 km). Teemo, on his mint disc, walks one lap a minute.
  - A "Pause motion" button stops everything (WCAG 2.2.2). Reduced motion starts
    paused.
  - Rendering stops when the hero is off screen or the tab is hidden, and the
    pixel ratio is capped at 1.5.
  - A first frame is drawn at once, without waiting for an animation frame.
- **Sections:** "How it works" pinned (320vh), the features grid, the Share
  colour field, Privacy in big type, Pricing, the finale (the map at dusk with
  Teemo), and a solid footer that is always last (`body` is a column with
  `min-height: 100svh`).
- **Motion:**
  - One curve, expo-out. Headlines reveal word by word out of a mask; the rest
    fades up 14 px; images settle from a scale of 1.04. No springs or bounce.
  - Native scroll only.
  - Reveals are added only by JS and only below the fold, so with no JS
    everything is visible.
- **No email** anywhere on the page.

## Not done, or only partly right (for V2 to V6 and P1)

- **No dog-spot pins anywhere** (the features card, Play frame 3). The fixture
  has none, so the cards also say "No dog spots mapped along this loop yet". It
  is marked on the page and in frame 3. P1 adds London pins to
  `play-screenshots.spec.ts`; then re-shoot.
- **Honesty: frames 1 and 2 show "Off-lead likely" (an Unlock feature) without
  the Unlock tag.** P3 should either tag them, or shoot frames 1 and 2 on the
  free tier, which hides the badge.
- **The hero's loops are routed by the throwaway script, not by Offlead's
  router.** The 60 min loop is 3.5 km: the Common has no longer loop from that
  corner that doesn't repeat a path. V4 should take its three loops from the
  real service (GraphHopper) for the same start.
- **The mask is 468 KB** (2309 × 1297 WebP). V4's budget is about 50 KB, so
  downsample to about 1024 px and blur. The shader already blurs, so little is
  lost.
- **The Play button is a placeholder pill.** The official badge comes with W3.
- **The QR code** is a checkerboard placeholder.
- **The pricing shows "£4.99"** as text (`site-vision.md` §7, question 4).
- **Not checked yet:**
  - axe, keyboard order, 200% text;
  - the legal pages with the new navbar and footer;
  - the real reduced-motion and no-WebGL fallbacks (poster image);
  - Lighthouse;
  - the A15's Chrome.
  These are V6.
- **The 3D software renderer** (SwiftShader) made the stills. Colours match a
  GPU, but grain and line weight may differ slightly on a real screen.
- **Found in passing:** `apps/web/brand/assets/teemo.svg` is not valid XML on
  its own: its first comment contains `--`. It fails as an `<img>`. The live
  site inlines it, so it's harmless there, but anything that loads the file
  directly gets a broken image.

## Questions for the owner (from `site-vision.md` §7)

**Approved, 2026-11-01** ("Approve, start V2"). Questions 2 to 4 were taken as the mock-up shows
them: Figtree 700 headlines, Teemo walks the hero loop, "£4.99" shown. Question 5 stays open
until P1's pins are in the frames. The approved design is now DESIGN §10 and SPEC decision 81.

1. Is direction A, the living map, right?
2. Figtree or Nunito for headlines (`nunito-*` stills, `*-nunito` frames)?
3. Should Teemo walk the hero loop? The bar's "Teemo on loop" switch shows both.
4. Should the pricing section show "£4.99"?
5. Are Play frames 1 to 3 right before all 8 are made? Light or dark for each?
