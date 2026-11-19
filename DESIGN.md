# Offlead Design System

**Direction: Friendly Field, with Quiet Morning spacing.** Duolingo-grade
character warmth on a calm white canvas. Chunky, tactile controls; lots of air;
the map is the hero; Teemo appears at moments, not on every screen.

**Vibe:** effortless, thoughtful, joyful. **Never:** crowded, generic,
demanding.

Every screen follows this file. Tokens are written into code as CSS variables
(Tailwind 4 `@theme`) in the build. Never use a raw hex value in components.

Moodboard: https://claude.ai/artifact/YA8gU9WgaUu44MEygsVZDJ

---

## 1. Colour

All ratios are WCAG 2.x, computed 2026-10-27. Text needs ≥ 4.5:1;
large text, icons, borders and the route line need ≥ 3:1.

### Light

| Token           | Hex       | Role                                              | Contrast                                |
| --------------- | --------- | ------------------------------------------------- | --------------------------------------- |
| `bg`            | `#FFFFFF` | App background                                    | —                                       |
| `surface`       | `#F4F7F2` | Cards, chips, sheets on the map                   | —                                       |
| `text`          | `#122117` | Primary text, icons                               | 16.7 on bg · 15.5 on surface            |
| `text-muted`    | `#4D5C52` | Secondary text, captions                          | 7.1 on bg · 6.6 on surface              |
| `text-disabled` | `#8A978F` | Disabled labels only                              | 3.0 on bg (exempt)                      |
| `border-subtle` | `#DCE5DD` | Decorative dividers only (rare)                   | decorative                              |
| `border-strong` | `#768A7D` | Inputs, selected outlines                         | 3.7 on bg · 3.4 on surface              |
| `primary`       | `#14532D` | Primary buttons, links, active tab, selected chip | 9.1 on bg                               |
| `primary-hover` | `#1B6B3B` | Primary hover (web)                               | white on it 6.5                         |
| `primary-lip`   | `#0B3A1E` | 4px pressable lip under primary controls          | decorative                              |
| `on-primary`    | `#FFFFFF` | Text and icons on primary                         | 9.1 on primary                          |
| `primary-soft`  | `#E3F0E6` | Secondary button fill, selected rows              | primary on it 7.8 · text 14.2           |
| `accent`        | `#B0245F` | Berry: off-lead estimate, "new park", focus ring  | 6.4 on bg · 6.0 on surface              |
| `route`         | `#C2185B` | Route line on the map                             | 4.3 on park · 3.7 on wood · 5.3 on land |
| `route-casing`  | `#FFFFFF` | 2px casing either side of the route               | —                                       |
| `success`       | `#16794A` | Walk saved, report sent                           | 5.4 on bg · 5.0 on surface              |
| `warning`       | `#9A5B00` | Weak GPS, battery saver                           | 5.4 on bg · 5.0 on surface              |
| `error`         | `#B42318` | Failures, destructive actions                     | 6.6 on bg · 6.1 on surface              |

### Dark (follows the system setting from day one)

| Token           | Hex              | Contrast                                |
| --------------- | ---------------- | --------------------------------------- |
| `bg`            | `#0C1410`        | —                                       |
| `surface`       | `#142019`        | —                                       |
| `text`          | `#EAF1EC`        | 16.3 on bg · 14.6 on surface            |
| `text-muted`    | `#A2B3A8`        | 8.5 on bg · 7.6 on surface              |
| `text-disabled` | `#6B7A71`        | 4.1 on bg (exempt)                      |
| `border-subtle` | `#283930`        | decorative                              |
| `border-strong` | `#5F7A69`        | 4.0 on bg · 3.6 on surface              |
| `primary`       | `#86DCA8`        | 11.4 on bg                              |
| `primary-hover` | `#A3E7BD`        | on-primary on it 12.0                   |
| `primary-lip`   | `#4FA877`        | decorative                              |
| `on-primary`    | `#08200F`        | 10.5 on primary                         |
| `primary-soft`  | `#173524`        | primary on it 8.2 · text 11.6           |
| `accent`        | `#FF7FB0`        | 7.9 on bg · 7.1 on surface              |
| `route`         | `#FF5C9A`        | 5.1 on park · 4.5 on wood · 6.2 on land |
| `route-casing`  | `#0C1410` (= bg) | —                                       |
| `success`       | `#74D39C`        | 10.3 on bg                              |
| `warning`       | `#F2B84B`        | 10.5 on bg                              |
| `error`         | `#FF8F85`        | 8.5 on bg                               |

### Added after the T6 review (2026-10-27)

| Token                | Light                                     | Dark                                       | Role                                                                                                             |
| -------------------- | ----------------------------------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `segment-thumb`      | `#FFFFFF`                                 | `#1F2D25`                                  | Selected segment of the Time / Steps toggle; always with a 1.5px `border-strong` border so it reads on `surface` |
| `surface-hover`      | `surface` mixed 4% toward `text` (darker) | `surface` mixed 8% toward `text` (lighter) | Chip hover                                                                                                       |
| `primary-soft-hover` | `primary-soft` mixed 6% toward `text`     | `primary-soft` mixed 8% toward `text`      | Secondary button hover                                                                                           |

**Rule:** in the dark theme, hovers _lighten_. Darkening an already-dark fill is invisible.

### Map style (forked from an OpenFreeMap style, both themes)

| Token             | Light     | Dark      |
| ----------------- | --------- | --------- |
| `map-land`        | `#F1F3EE` | `#18211D` |
| `map-park`        | `#C9E4CF` | `#24402F` |
| `map-wood`        | `#B3D5BC` | `#2D4B3A` |
| `map-water`       | `#CDE2F0` | `#28414F` |
| `map-road`        | `#FFFFFF` | `#3B473F` |
| `map-road-casing` | `#E2E6E0` | `#29332D` |
| `map-label`       | `#47554B` | `#B9C8BE` |

- **`map-label` (light)** was `#4D5C52`, 4.43:1 on `map-wood`; it is now
  `#47554B` (4.9 on wood, 5.8 on park, 7.0 on land) so every label clears 4.5:1
  (T26, M10). The dark map was lifted one step in X3 (finding 16) so the park, roads and labels read.
- **Route:** 5px line in `route`, drawn on a 9px `route-casing`, with round
  caps and joins. Start/end marker: a 12px `primary` dot with a 2.5px casing.
- **Recorded track** (history): `primary` at 4px.
- **While walking** (revised after the T8 review, and again after the T26
  accessibility audit, S2): the **remaining** loop is `route` at **65%
  opacity, 3px** on the 9px casing (3.3:1 against the casing in both themes;
  45% was 2.2:1, under the 3:1 a graphic needs); the **walked** part is full
  `route` at 5px; a **position dot** (12px `route` with a 2.5px `route-casing`)
  marks the walker. Progress must be readable at a glance in both themes, and
  by more than colour: the walked part is also thicker.
- **On the loops map** (decision 67): the same **position dot** marks where the walker
  starts (their GPS fix or postcode). When the selected loop starts more than 150 m from
  them, a **connector** shows the walk to it: a dashed `route` line, 3px at 75% opacity,
  dashes of 2 and gaps of 1.5 line widths, no casing, drawn under the loop from the dot to
  the loop's start marker. The map frames the loop and the dot together. Nothing about it
  moves, so reduced motion changes nothing; it follows the theme with the route.
- Keep the map quiet: labels in `map-label`, no POI icons except our dog pins.

### Rules

- **One primary** (pine) for actions, links and selection. **One accent**
  (berry) for "this is special" (estimates, new parks, focus) and the route.
- Never put green text on a green map, and never use the accent for large
  fills.
- Status colours are only for status, never decoration.

---

## 2. Typography

| Role                                          | Family                 | Weights       | Licence     |
| --------------------------------------------- | ---------------------- | ------------- | ----------- |
| Display: headings, stat numbers, Teemo speech | **Nunito** (variable)  | 800, 900      | SIL OFL 1.1 |
| Body: UI text, labels, paragraphs             | **Figtree** (variable) | 400, 500, 600 | SIL OFL 1.1 |

Self-host both as WOFF2 subsets (Latin, Latin-ext); no Google Fonts CDN in
the app. Fallbacks: `ui-rounded, system-ui, sans-serif` (display) and
`system-ui, -apple-system, "Segoe UI", Roboto, sans-serif` (body). Nunito's
digits are equal width, so use it for live counters (time, distance).

### Scale (rem-based so system text size scales it; tested at 200%)

| Token        | Size / line height | Font                           | Use                                                  |
| ------------ | ------------------ | ------------------------------ | ---------------------------------------------------- |
| `display-xl` | 44 / 48            | Nunito 900, −1% tracking       | Hero stats (walk time on the summary and share card) |
| `display-l`  | 32 / 38            | Nunito 900                     | Screen titles ("How long have you got?")             |
| `title`      | 24 / 30            | Nunito 800                     | Section titles, loop names on large cards            |
| `subtitle`   | 20 / 26            | Nunito 800                     | Card titles, sheet titles                            |
| `body`       | 16 / 24            | Figtree 400 (500 for emphasis) | All running text; the minimum for paragraphs         |
| `small`      | 14 / 20            | Figtree 500                    | Secondary info, stat labels, buttons in dense rows   |
| `caption`    | 12 / 16            | Figtree 600, +2% tracking      | Badges, tab labels, map credits; never paragraphs    |

- Large text (X1): a screen is tested at 200%. A sheet over a map takes 78% of the
  screen when its content cannot fit (the card scrolls, the buttons stay pinned);
  a card name stops at two lines and its thumbnail steps aside; a modal that
  takes money pins its action row and scrolls only the middle.
- Text blocks are at most 65 characters wide (landing and legal pages).
- Headings use `text-wrap: balance`.
- Use sentence case everywhere; no all-caps except tiny eyebrow labels on
  the landing page.

---

## 3. Spacing and layout

**Scale (Quiet Morning: steps up quickly):** `space-1` 4 · `space-2` 8 ·
`space-3` 16 · `space-4` 24 · `space-5` 32 · `space-6` 48 · `space-7` 64.

- **Screen gutter:** 16px (24px at ≥ 600px), always
  `max(gutter, safe-area-inset)`.
- **Inside a card:** 16px padding; 16px between groups; 8px between related
  items.
- **Between sections on a screen:** 32px; on the landing page, 48–64px.
- **Separation:** no borders or shadows on cards; space and the `surface`
  fill do the separating.
- **Mobile (default):** a single column, max 560px. The map is full-bleed
  under a bottom sheet.
- **Web ≥ 768px** (web build only: dev and e2e; decision 74): two panes. The
  map fills the left; a 420px panel on the right holds the sheet content.
- **Touch targets:** at least 48 × 48px. Primary buttons are 52px tall.
- **Density:** at most one primary action per screen, and at most 3 loop
  cards (swipeable, one visible at a time on phones).

---

## 4. Radius and shadows

| Token         | Value | Use                                                     |
| ------------- | ----- | ------------------------------------------------------- |
| `radius-sm`   | 8px   | Map thumbnails inside cards, small icons                |
| `radius-md`   | 16px  | Buttons, inputs, toasts                                 |
| `radius-lg`   | 22px  | Cards, the top corners of bottom sheets, the share card |
| `radius-pill` | 999px | Chips, badges, the tab-bar active pill                  |

| Token    | Light                            | Dark                                            | Use                       |
| -------- | -------------------------------- | ----------------------------------------------- | ------------------------- |
| `lip-lg` | `0 4px 0 primary-lip`            | `0 4px 0 primary-lip`                           | Primary button            |
| `lip-sm` | `0 3px 0 primary-lip`            | `0 3px 0 primary-lip`                           | Selected chip             |
| `sheet`  | `0 -8px 24px rgba(12,20,16,.12)` | `0 -1px 0 border-subtle` (a line, not a shadow) | Bottom sheet over the map |

Nothing else gets a shadow.

---

## 5. Motion

Level **"more"** (owner, 2026-10-30): springier, small overshoots, staggered
entrances. The tokens live in `styles/tokens.css` as `--ol-*` and in
`src/ui/motion/tokens.ts` for code; `motionTokens.test.ts` keeps the two the
same.

| Token           | Value                                           | Use                                                                    |
| --------------- | ----------------------------------------------- | ---------------------------------------------------------------------- |
| `dur-instant`   | 100ms                                           | Press going down, colour changes, toggles                              |
| `dur-quick`     | 200ms                                           | Exits, small fades                                                     |
| `dur-base`      | 250ms                                           | Enters (fades), sheet snaps, card swipes, space opening                |
| `dur-screen`    | 300ms                                           | Screen transitions; the longest anything but the route and Teemo takes |
| `dur-reduced`   | 150ms                                           | Every reduced-motion crossfade (opacity only)                          |
| `dur-route`     | 1.2–2.0s (scaled by loop length; 1.6s for 3 km) | Route drawing itself                                                   |
| `dur-celebrate` | 0.8–1.5s                                        | Teemo's one-shot reactions                                             |
| `ease-out`      | `cubic-bezier(0.2, 0, 0, 1)`                    | Default for everything that enters or moves (tweens)                   |
| `ease-in-out`   | `cubic-bezier(0.45, 0, 0.2, 1)`                 | Route draw, progress fill                                              |
| `ease-away`     | `cubic-bezier(0.33, 0.17, 0.67, 0.5)`           | A dialog or panel dismissed: leaves at once, speeds away (exits only)  |
| `spring-press`  | 800 / 38 · ~6% overshoot · 90% in 90ms · 250ms  | A press let go                                                         |
| `spring-pop`    | 1000 / 38 · ~9% · 90% in 75ms · 300ms           | Small marks arriving: a chip's pop and tick, pins, a dot, a badge      |
| `spring-glide`  | 700 / 42 · ~2% · 90% in 112ms · 280ms           | A selection moving: segmented thumb, tab pill, carousel dots           |
| `spring-enter`  | 600 / 36 · ~3% · 90% in 113ms · 300ms           | Things arriving: notices, rows, cards, dialog panels                   |
| `spring-teemo`  | Motion spring `{ stiffness: 400, damping: 22 }` | Teemo hops, celebration overshoot (Teemo and rare delight only)        |
| `stagger`       | 40ms                                            | Between items arriving together; cards reach 3, rows 6                 |
| `rise`          | 8px                                             | How far an arriving item rises                                         |
| `press-scale`   | 0.97 (`press-scale-card` 0.985)                 | Held pressables (cards and list rows)                                  |
| `blur`          | 4px                                             | Whole-content crossfades only (Shuffle, loading to content)            |

**Springs in CSS.** A spring is "stiffness / damping" (mass 1), its overshoot,
how soon it covers 90% of the way, and its CSS length. In CSS each is one
variable holding a duration and the `linear()` curve the spring plays, cut
where it is within 0.5% of rest: `transition: scale var(--ol-spring-press)`,
or `animation: name var(--ol-spring-pop) both`. In Motion (lazy chunks only)
it is `motionSpring('enter')` from `ui/motion/tokens.ts`. A CSS transition
interrupted mid-way starts again from where it is, without the speed it had;
for a value that is re-triggered fast and must keep its speed, use Motion.

**Rules.** Enters ease out (or spring); exits are quicker than enters and
never spring; nothing takes longer than `dur-screen` except the route and
Teemo; transform and opacity only (a box's height only where content must
push what is below, and the 4px `blur` only where it is named); input works
during every animation, and what is leaving is `inert`. CSS first, so the
first load carries no animation engine (Motion's stays in lazy chunks, lesson
T06/T25); first-load JS stays at or under 150 KB gzip.

**Reduced motion** (`prefers-reduced-motion: reduce`, set via
`<MotionConfig reducedMotion="user">` for Motion, the media query for CSS):
nothing moves. The travel tokens (`rise`, `blur`, `press-scale`) are zero or
1 under it, so anything built on them only fades; what appears or goes
crossfades over `dur-reduced` (150ms, opacity only); presses, selections and
indicators change at once.

### Shared pieces (`src/ui/motion`, `styles/motion.css`)

Every builder uses these rather than writing their own. All are CSS (no JS
in the first load) except where noted.

- **`ol-press`** (class): put it on anything pressable. Held (`:active`, or
  react-aria's `data-pressed`, which the keys set too), it scales to 0.97 over
  `dur-instant`; let go, it springs back on `spring-press`. Add
  **`ol-press-card`** on cards and list rows (0.985), or **`ol-press-lip`** to
  keep the scale at 1 (the primary button, whose press is its 4px drop). It
  also transitions background, colour and shadow over `dur-instant`. Don't
  add `transition-*` utilities beside it (they win and replace it). Reduced:
  no scale, no transitions. `Button`, `Chip` and the map controls already
  carry it.
- **`ol-glide`** (class): a selection indicator moving between items, on
  `spring-glide` (`transform` and `translate`). The segmented thumb uses it;
  so does the tab pill (M1) and the carousel's active dot (M5). Reduced: it
  jumps.
- **`ol-pop`** (class) with **`data-on`**: a small mark that pops in from
  `--ol-pop-from` (0.5) on `spring-pop` when `data-on` is set, and shrinks out
  over `dur-quick` when it goes. Only a change animates; a mark on at mount is
  at rest. Reduced: fades over `dur-reduced`.
- **`ol-reveal-x`** (class) with **`data-on`**: an inline slot whose width
  opens over `dur-base` (closes over `dur-quick`), so a tick making room
  pushes the label over instead of jumping it. One child, which clips.
- **`pop(el)` / `usePopOnChange(ref, on)`** (`ui/motion/pop.ts`, a Web
  Animation, no Motion): scales an element from 0.94 to rest on `spring-pop`,
  read from the CSS variable. The hook pops each time `on` turns true, never
  on mount. Nothing under reduced motion.
- **`<Presence show index? stagger? grow? collapse? appear? as? onExited?>`**
  (`ui/motion/Presence.tsx`): shows and hides content. Enter: fades in over
  `dur-base` and rises `rise` (8px) on `spring-enter`, after
  `staggerMs(index, stagger)` (40ms apart; `stagger` 6 for rows, 3 for cards;
  later items arrive with the last). Exit: fades over `dur-quick` while its
  space closes (grid rows 1fr to 0fr), so nothing below jumps; then it
  unmounts and calls `onExited`; it is `inert` while it leaves. `grow` opens
  its space on enter too (an item added later); `collapse={false}` keeps the
  space (something over the map); `appear={false}` shows a restored screen at
  rest. Renders `<as class="ol-presence" data-motion><div
class="ol-presence-inner">`. Keep a live region (`role="status"`) outside
  it. A parent's flex or grid `gap` stays until it unmounts: put the spacing
  inside the item. Reduced: a 150ms fade; the space closes at once after it.
  About 0.9 KB gzip the first time a shell screen uses it.
- **`usePresentItems(items, keyOf)`** (`ui/motion/usePresentItems.ts`): for
  lists whose rows can be added or deleted. It keeps a removed item, in its
  place, with `show: false` until its `onExited`; `isNew` marks items added
  after the list first had items (enter with `grow`, no stagger); the first
  batch, even one that loads late, staggers in.
- **Tokens in code** (`ui/motion/tokens.ts`): `dur`, `ease`, `springs`,
  `motionSpring(name)` for Motion, `springTeemo`, `staggerMs(index, count)`,
  `STAGGER_CARDS` (3), `STAGGER_ROWS` (6), `RISE_PX`, `BLUR_PX`,
  `PRESS_SCALE`, `PRESS_SCALE_CARD`. No Motion import: safe in the first load.

**Settled, for e2e.** Specs wait on state, never on time
(`e2e/motion-support.ts`). Pieces whose motion JS tracks carry
`data-motion="entering" | "exiting" | "settled"` (Presence; M1 to M9 add it to
anything else they track). CSS-only pieces are settled when no finite
animation in them runs. `settled(locator)` waits for both; `freezeAt(locator,
ms)` and `release(locator)` hold a frame mid-animation for a screenshot or a
position check. CSS transitions and Web Animations run on the document
timeline, which Playwright's fake clock does not hold, so these work with
`page.clock` installed or paused; Motion's own animations stall on a paused
clock (lesson CI-E2E). `/dev/motion` shows every piece.

**Fast motion, for e2e** (E1). CI's e2e job runs on 2 vCPUs with a
software-rendered Chromium, where every frame of motion is drawn on the CPU
(SwiftShader, mostly in the GPU process): opening a loops screen took about
9 CPU-seconds on a laptop, 6 of them the map's motion, and after the motion
pass the job ran past its 30 minutes. So the e2e config starts every test with the
localStorage flag `offlead-e2e-motion = fast` (`e2e/storage.ts`), and the app
(`app/e2eMotion.ts`, installed by `main.tsx` in dev builds only, so production
has none of it and no user has the flag) then: cuts between screens instead of
running a View Transition; ends every CSS animation and transition at once
(duration and delay 0) and every Web Animation it starts (`SwapIn`, pops,
chips); shortens the spring tokens JS reads from CSS to 1ms; skips Motion's
animations (`MotionGlobalConfig.skipAnimations`: the sheet's snaps, the card's
draw-in, Teemo); and gives the map's own motion (the route draw, flights, the
follow camera, the bin line, pin and symbol fades) 1ms (`mapMs` in
`lib/map/motion.ts`). End states are unchanged and the same code runs, so
`settled()`, the route's `drawn` state and every assertion about the screen at
rest hold. Specs about motion itself opt back in with
`test.use({ storageState: realMotion })`: `motion`, `screens`,
`m23-dialogs-notices`, `m789-motion`, `loops-arrival`, `dev-ui`, j3-summary's
draw-in, map's draw and fly, j1's fly and draw, bin's note and line, the whole
`mobile-reduced-motion` project, and the manual `a11y-audit` driver. A new
spec that asserts a transition, a frame mid-animation, a duration or a
`settled` state reached over time does the same.

### What animates

Each item: what moves, from where, its token, stagger, exit, and its
reduced-motion form (reduced: "fade" is opacity over `dur-reduced`).

- **Press (M4).** Every pressable: buttons, chips, map controls (zoom,
  re-centre, the credits "i", the loop options button), icon buttons, list
  rows. Scales to 0.97 (cards and rows 0.985) over `dur-instant`, back on
  `spring-press` (`ol-press`). The primary button keeps its press: it drops
  4px as its lip goes, and comes back on `spring-press`. Reduced: no scale;
  the colour and the primary's drop change at once.
- **Selection (M4).** The Time/Steps thumb glides on `spring-glide`; the
  labels' colour follows over 200ms. A chip chosen pops (0.94 to 1 on
  `spring-pop`) as its fill and lip change over `dur-instant`. Toggle chips
  (the loop options) show a tick while on: its room opens over `dur-base` and
  the tick pops in from 0.5 on `spring-pop`; off, it shrinks out and its room
  closes over `dur-quick`. Reduced: the thumb jumps, no pop, the tick fades.
- **Screens (M1).** A route change slides 24px and fades over `dur-screen` on
  `ease-out`: forward from the right, Back from the left; the old screen
  fades out over `dur-quick`. A tab switch crossfades only. The walking screen
  crossfades over `dur-base` without moving (lightened for the A15, SPEC 80). View Transitions, started by the router for
  every navigation (`app/TransitionRouter.tsx`; the kind, forward, back, tab
  or walking, is named on `<html data-nav>` while one runs, and
  `styles/screens.css` animates it), so no animation JS in the first load;
  browsers without them cut, as before. A lazy screen's chunk is fetched
  before its transition starts, so the new frame is never empty. During a
  tab switch the tab bar stays still and its active pill glides on
  `spring-glide` (`ol-glide`). A tap during a transition ends it and reaches
  its control. Reduced: a crossfade over `dur-reduced`; the pill jumps.
- **Dialogs and panels (M2).** The four dialogs (place, end walk, delete walk,
  send loop): the scrim fades in over `dur-base`; the panel fades and scales
  from 0.96 on `spring-enter`. Exit: panel and scrim fade, the panel to 0.98,
  over `dur-quick` on `ease-away`. React-aria's `data-entering` and
  `data-exiting` drive them in CSS. The loop options panel and the credits
  panel grow from their button: `transform-origin` at the trigger, from 0.9
  and faded, on `spring-enter`; out to 0.95 over `dur-quick`. Reduced: fade.
  Built (M23): `ol-scrim` and `ol-dialog` (styles/overlays.css) on the
  ModalOverlay and Modal. The scrim fades its colour, never its opacity (the
  panel is inside it), and a leaving dialog takes no pointer events, so what is
  under it works at once. A dialog whose state is cleared as it closes keeps
  its content until it has gone (`useHeld`). The two panels are `<GrowPanel>`
  (`features/loops`): `ol-grow` with `data-state`, kept mounted until the exit
  has played, `inert` while it leaves, `data-motion` for `settled()`.
- **Notices and lines (M3).** The screen-on notice, the bin result, the rule,
  livestock, access and water lines, "options not applied": `<Presence>`.
  They fade in and rise 8px on `spring-enter`; they leave by fading while
  their space closes over `dur-quick`, so nothing below jumps. Several arriving
  together stagger 40ms. Reduced: fade, the space closing after it. Built
  (M23): a parent's `gap` stays until the item unmounts, so an item carries its
  own space inside (`pt-` or `pb-`) and cancels the gap with a negative margin
  (`NoticeSlot` over the walking map, the loop card's lines, the loop rule line);
  the live region stays outside, and text that is emptied as it leaves is held
  (`useHeld`). Lines already on a card at mount enter with it; the lines do not
  open their space (`grow`) inside the loops sheet, so it never changes height
  as they arrive, only as they leave.
- **Loops screen (M5).** Cards arrive staggered when loops land
  (`staggerMs(i, STAGGER_CARDS)`: 40ms, the first 3), fading in over
  `dur-base` and rising 8px on `spring-enter`; each card's badges (green
  share, off-lead, dog spots: their data comes with the loop) then pop in from
  0.8 on `spring-pop`, 120ms after their card and 40ms apart
  (`features/loops/loopsMotion.css`). Shuffle swaps old for new, and so does
  the loading state handing over to the loops (M9): the old content, as a
  still copy laid over the new (out of the layout, `inert`, `aria-hidden`),
  fades out over `dur-quick` into a 4px `blur`, the new fades in out of it
  over `dur-base` (`SwapIn`, Web Animations). The sheet's height follows the
  new content only; the copy is clipped to it. The carousel's active dot
  morphs (widens from 8 to 24px, inside its 48px button) on `spring-glide`;
  the intro's step dots do the same. Map pins fade in as their first tiles
  load (MapLibre `icon-opacity` 0 to 1 on `icon-opacity-transition`, 250ms,
  once per style); tiles that load later bring their pins in on MapLibre's
  own symbol fade (`fadeDuration`, 300ms). Reduced: the cards fade over
  `dur-reduced` together, no badge pop, the swap crossfades over
  `dur-reduced` with no blur, the dot changes at once, the pins fade over
  `dur-reduced`.
- **Home and intro (M6).** The home map's loop draws in on first paint
  (`dur-route` for 3 km, 1.6s, on `ease-in-out`); its pins then pop in from
  0.5 on `spring-pop` once it has drawn, 40ms apart (the first 6), each about
  its own middle (`features/walk/homeMap.css`, CSS only: the home screen is in
  the first load). The intro's next step slides 24px in and fades over
  `dur-screen` on `ease-out`. Teemo's idle stays as it is. Reduced: the loop
  and pins appear; a step fades over `dur-reduced`.
- **Lists (M7).** Walks history, places in Settings, stats cards: rows fade
  and rise in (`<Presence index>`, `STAGGER_ROWS`: 40ms, the first 6). A
  deleted row fades while its space closes (`usePresentItems`); an added
  place opens its space and rises in (`grow`). Rows press to 0.985. Reduced:
  fade. Walks history and My places use `<Presence>`; a stats tile is a `dl`
  group and a stats row never leaves, so they use the CSS `ol-rise-in`
  (`<RiseItem>`, same delay and curve). Only the first batch rises: rows
  that scroll into the windowed history, or a block that appears later,
  arrive at rest. A walk deleted on its detail screen is drawn once more in
  the history it returns to (the data is already gone) and collapses away;
  its month header counts only the walks that stay.
- **Walking (M8).** The bin line draws from the walker towards the bin
  (`stroke-dashoffset`, 600ms `ease-in-out`, a route line). A dropped place
  pin lands with a small bounce: falls 12px and lands on `spring-pop`, fading
  in over `dur-instant` (a place made in the last 5s and never drawn before:
  `placesLayer.ts` plays it on its own one-pin layer, frame by frame on
  MapLibre's `icon-translate`, the curve read from the CSS token; any map with
  places, loops screen included). The panel's notices follow M3. MapLibre has
  no line trim and cannot dash a gradient, so the bin line's own geometry
  grows (one `setData` a frame on a two-point source; the dashes stay where
  they are, so it reads as drawn); "Hide bin" fades it over `dur-quick`.
  Reduced: the bin line fades in over `dur-reduced`, whole, and out the same;
  the pin appears.
- **Loading to content (M9).** Wherever a loading state hands over to content
  (loops, walk detail, stats): the loading state fades out over `dur-quick`;
  the content fades in from a 4px `blur` over `dur-base`. Never a cut.
  Reduced: a crossfade over `dur-reduced`, no blur. `<Handover>` (`ui/Handover.tsx`)
  does it for walks history, walk detail and stats: the loading line floats
  over the top of the content's place (`<Presence>`), the content is
  `ol-handover-in` (a CSS animation with no fill at rest, so nothing is left
  under a filter).
- **Bottom sheet:** dragging follows the finger; snaps over 250ms. The half
  snap is sized to its content, so a card is never cut (at 130% text it is
  taller than half the screen); only a body taller than the full snap scrolls.
  Reduced: snaps without the spring.
- **Loop cards:** swipe with momentum. The map flies to the selected loop over
  600ms, and its route draws. Reduced: the map jumps; the route appears.
- **Walking:** the walked part of the route fills along the loop. The
  progress bar eases.
- **Summary (S1, the share card).** Teemo celebrates and canvas-confetti fires
  once. The first card shown draws itself in: its route draws over `dur-route`
  (scaled by the walk's length) on `ease-in-out`, and its time, distance, steps
  and % green count up from 0 over 600ms on `ease-out`, both starting as the
  card appears. Only the route and the numbers are redrawn per frame, over a
  copy of the card rendered once without them (§8), and the card ends on the
  renderer's own pixels. It plays once per visit, on the first layout only.
  Once the numbers land, the achievement chips arrive: their row opens its
  space over `dur-base` (Presence `grow`), and each chip fades in and pops from
  0.5 on `spring-pop`, 40ms apart (the first 3). Swiping between layouts is the
  scroller's own snap; the dots and the arrow keys scroll smoothly, and the
  current dot widens from 8 to 24px on `spring-glide`. The heart pops (from
  0.6 on `spring-pop`) as it fills; the close, heart, photo and dot buttons
  press (`ol-press`). "Save anyway?" rises in with its space opening, and
  closes its space as it goes (Presence). Reduced: no confetti, Teemo still,
  the card is drawn whole at once (no draw-in, no count-up), chips and the
  panel fade over `dur-reduced`, the dot and a layout change jump.
- **Teemo** (hand-made SVG animated with Motion, `ui/teemo`; SPEC decision
  50): `idle` (home: two breaths, one wag, blinks about 3 s apart, still
  within 5 s), `sniff` (loading loops: sniff, sniff, pause, tail going; it
  loops only while loading, as a loading indicator), `celebrate` (summary:
  one hop that lands on `spring-teemo`, tail thumping, about 1.2 s within
  `dur-celebrate`), `rest` (empty states: lying down, two sleepy breaths),
  `oops` (errors and not found: the head tilts in on `spring-teemo`). Idle
  movement stops within 5 s (WCAG 2.2.2). Reduced: each pose still, with no
  idle loop and no sniff loop.

**Low-end phones:** Teemo has no runtime to load and animates only
transforms on a few SVG groups, at 96–120 px; a pose is a few KB of
markup. There is no separate fallback. The shared pieces are CSS transitions
of transform and opacity, which the compositor runs off the main thread, so a
panning map does not hold them up.

---

## 6. Components and states

Every interactive component defines **hover** (web only), **focus-visible**,
**active/pressed**, **disabled** and, where relevant, **loading** and
**selected**.

**Focus ring (all components):** 2px `accent` outline with a 2px offset;
never removed.

| Component                           | Default                                                                                                 | Hover                                   | Active / pressed                               | Disabled                                      | Other                                                                                                                             |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------- | --------------------------------------- | ---------------------------------------------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| **Button, primary**                 | `primary` fill, `on-primary` label (Figtree 600, 16px), `radius-md`, 52px high, `lip-lg`                | `primary-hover`                         | drops 4px, lip removed; back on `spring-press` | `surface` fill, `text-disabled` label, no lip | Loading: label replaced by 3 bouncing dots (reduced motion: static "…"), keeps its width                                          |
| **Button, secondary**               | `primary-soft` fill, `primary` label, no lip                                                            | fill 6% darker (dark theme: 8% lighter) | scale 0.97 (`ol-press`)                        | as primary disabled                           | —                                                                                                                                 |
| **Button, quiet**                   | `primary` label, no fill                                                                                | underline                               | `primary-soft` fill, scale 0.97                | `text-disabled`                               | For "Not now", "Skip"                                                                                                             |
| **Link**                            | `primary`, underline at 2px offset                                                                      | underline 2px thick                     | `primary-hover`                                | —                                             | External links get an arrow icon                                                                                                  |
| **Chip** (time options)             | `surface` fill, `text`, pill, 40px high                                                                 | fill 4% darker (dark theme: 8% lighter) | scale 0.97                                     | `text-disabled`                               | **Selected:** `primary` fill, `on-primary` text, `lip-sm`; pops on `spring-pop`. A toggle chip (`tick`) shows a tick that pops in |
| **Segmented toggle** (Time / Steps) | `surface` track; selected segment `segment-thumb` fill + 1.5px `border-strong` border, `text` label     | —                                       | —                                              | —                                             | Thumb glides on `spring-glide`                                                                                                    |
| **Input** (postcode)                | `bg` fill, 1.5px `border-strong`, `radius-md`, 52px high                                                | border `text-muted`                     | —                                              | `surface` fill, `text-disabled`               | **Focus:** border `primary` + focus ring. **Error:** border `error` + message below in `error`                                    |
| **Loop card**                       | `surface`, `radius-lg`, 16px padding, map thumbnail (`radius-sm`), title, stats, badges, primary button | —                                       | — (not pressable; its button is)               | —                                             | **Selected** (in the carousel): map highlights its route                                                                          |
| **Badge**                           | Pill, `caption`, `bg` fill on `surface`                                                                 | —                                       | —                                              | —                                             | Variants: green share (`success` text), off-lead estimate (`accent` text + "estimate" label), pins (`text`)                       |
| **Bottom sheet**                    | `bg`, top corners `radius-lg`, grab handle 36×4 `border-subtle`, `sheet` shadow                         | —                                       | Dragging follows the finger                    | —                                             | Snap points: peek / half / full                                                                                                   |
| **Tab bar**                         | `bg`, 64px + safe area, 3 items (icon + `caption` label)                                                | —                                       | —                                              | —                                             | **Active:** filled icon + `primary` label on a `primary-soft` pill. **Inactive:** regular icon + `text-muted`                     |
| **Banner**                          | Full-width strip under the header, icon + text + action                                                 | —                                       | —                                              | —                                             | Variants: warning (weak GPS), error (no signal), info                                                                             |
| **Toast**                           | `text` fill, `bg` text, `radius-md`, bottom above the tab bar                                           | —                                       | —                                              | —                                             | Auto-dismisses after 4s, or stays until tapped if it has an action                                                                |
| **Stat tile**                       | Number in `display-l` Nunito, label in `small` `text-muted`                                             | —                                       | —                                              | —                                             | Uses tabular figures                                                                                                              |
| **Map control** (recentre, layers)  | 48px circle, `bg`, `text` icon                                                                          | `surface`                               | scale 0.97 (`ol-press`)                        | —                                             | Placed above the sheet, safe-area aware                                                                                           |
| **Empty state**                     | Teemo pose (120px), `subtitle` line, `body` line, optional one button                                   | —                                       | —                                              | —                                             | Always says what will appear and how to get it                                                                                    |

### PropaApps mark (B1)

The maker's mark. The owner trades as PropaApps; the app is **Offlead**, and its name is never
replaced or paired with the maker's. The mark is a quiet signature, read after you have read the
page.

- **What it is:** a 24-unit rounded-square tile (radius 6) with a "P" knocked out of it, then
  "PropaApps" in mixed case. Both are outlines of Nunito at weight 700 (the display font; the
  "offlead" wordmark is 900 lower case), so it belongs to the family but is lighter and looks
  different. Capitals are 13.5 of the 24 units, so at the default 20px the name is as large as
  16px Nunito. The shape is path data in `src/ui/propaAppsMarkArt.ts`, the only place a
  redraw touches. It never waits on a font and is the same on the static pages (inline SVG,
  no script).
- **Colour:** one colour, `currentColor`, and it is always **`text-muted`**: `#4D5C52` on `bg`
  in light (7.1:1; 6.6 on `surface`) and `#A2B3A8` in dark (8.5:1; 7.6 on `surface`), so the
  name is text-contrast at 4.5:1 or better in both themes and in forced-colours modes. Never
  `primary` (that is Offlead's), never `accent`, never a fill behind it.
- **Sizes** (heights, in rem so they follow the system text size, tested at 130% and 200%):
  **16px** (`sm`, the smallest it is drawn), **20px** (`md`, the default in Settings and the
  footers), **24px** (`lg`, the largest in the product UI), **48px** (`xl`, for store art and
  the docs only). Width follows: about 5.5 times the height.
- **Clear space:** half its height on every side (10px at the default size), and at least
  `space-5` (32px) between it and the last section above it in a footer.
- **Where it appears:** after the line "Offlead is made by" (`small`, `text-muted`) at the
  bottom of Settings; in the footer of the in-app Privacy and Terms pages; and in the footer of
  the static landing, privacy and terms pages (`site.css` `.made`). Nowhere else: not on
  Walk, the walking screen, the summary, share cards, the tab bar, the first-run intro, the
  launcher icon or the header.
- **Never competes with "offlead":** never beside the "offlead" wordmark or in a header, never
  over 24px in the product, never animated, never a link (it
  goes nowhere), and Offlead's name, colour and Teemo come first on every page it is on.
- **Accessibility:** it is an image named "PropaApps", so the line reads "Offlead is made by
  PropaApps" once. Where visible text beside it already says "PropaApps" it is decorative
  (`decorative`, `aria-hidden`), never both.

---

## 7. Iconography and imagery

- **Icons:** **Phosphor** (`@phosphor-icons/react`, MIT), one set only.
  - `regular` weight by default; `fill` for active tabs and selected states.
  - 24px (20px in dense rows), coloured `text` or `text-muted`.
  - Useful glyphs: `PawPrint`, `Dog`, `Footprints`, `Path`, `Tree`, `Drop`,
    `Trash`, `BeerStein`, `Stethoscope`, `Coffee`, `Bag`, `MapPin`, `Timer`,
    `ShareFat`.
  - Fallback if Phosphor goes unmaintained: Tabler.
- **Dog pins on the map:** a 28px `bg` circle, a 1.5px `border-strong` ring
  and a 16px Phosphor glyph. Types: water (`Drop`), dog bin (`Trash`), dog
  park (`PawPrint`), dog-friendly pub (`BeerStein`), vet (`Stethoscope`),
  dog-friendly cafe or restaurant (`Coffee`) and bag dispenser (`Bag`). A
  crowded spot shows dog park, water, pub, cafe, vet, dog bin, dispenser, in
  that order. Vets, cafes and dispensers are on the map only: a loop's "dog
  spots" count stays water, dog bins, dog parks and pubs. The map has no
  legend: the glyphs carry the meaning.
  Playgrounds and schools (avoid-areas for quiet mode) and the mapped dog
  rules are not drawn on the map: a rule appears as a line of text on the
  loop (§9, "Mapped dog rule"; `dog:conditional` says "conditions for dogs"
  instead of "on lead"). Always "mapped rule", never "banned" or "illegal",
  and a loop through a mapped `dog=no` is left out of the three shown.
- **My places pin (the walker's own, T36):** a 32px `primary` circle with a 2px
  `bg` ring and an 18px `MapPin` glyph in `on-primary`, so it never reads as
  one of the shared dog pins. Kept in its own layer, under the route.
- **Teemo, a black Labrador** (hand-made SVG by the builder from Labrador
  references, animated with Motion; SPEC decision 50, which replaces Rive):
  - **Duolingo's rules:** about 15 shapes built from rounded rectangles,
    circles and rounded triangles; nothing pointy; geometric eyes (no ovals);
    flat colour; pill-shaped ground shadows; a strong silhouette; a slight
    quarter-turn as his best angle.
  - **Colours:** fur `#1B1E1C`, muzzle `#3A413C`, eye whites `#FFFFFF`,
    pupils `#0A0C0B`, tongue `#E9798F`. In dark mode, and on dark share
    cards, add a 3px `#CBD7CF` outline so he never disappears.
    Added in T25 (tokens `--ol-teemo-*`): `fur-deep` `#0F1211` (far legs,
    the ear), `sheen` `#4A5751` (tapered highlights: a black Lab's
    blue-grey shine), `mouth` `#5A1F2C`, `collar` `#1F7A45` (pine, lifted so
    it reads on black fur) with a `tag` in mint `#86DCA8`, and a pill
    `shadow` (12% `text` on light, 45% black on dark). Share cards always
    outline him (the sticker look).
  - **Breed cues** (Kennel Club standard): broad skull with a defined stop;
    a deep, square muzzle as long as the skull; ears that hang close and are
    set rather far back; a short-coupled body; the thick, tapering otter
    tail. He faces right in a slight quarter turn, with one eye showing.
  - **Where:** home greeting `idle` (120px, standing on the illustrated
    map); the first-run intro `idle` (120px, steps 1 and 3); loading loops `sniff` and loop
    errors `oops` (96px); summary `celebrate` (72px, beside the heading); empty states `rest`
    and not found / missing walk `oops` (120px); share cards `celebrate`
    as a sticker. Always decorative next to text that says the same thing.
  - **Appears at:** first open and greeting, loading loops, loops ready,
    walk summary, empty states, errors, milestones (e.g. the 100th walk).
  - **Never** on the walking screen. There, a small paw marker shows your
    position. **Never** used for guilt.
- **Photos:** only the user's own, as share-card backgrounds. No stock photos.
- **Map credits** are always visible (`caption`): "© OpenStreetMap
  contributors · OpenFreeMap · OpenMapTiles", and in GB "Contains OS data ©
  Crown copyright and database right". Where a bottom sheet would cover the
  line (phones), the credits are a compact "i" button instead (28px circle,
  48px target) at the top right of the map, in the row with Back, and it
  opens the same line in a small panel (OpenStreetMap's attribution guidance
  allows this on small screens). The wide layout keeps the line.
- **Re-centre** (`lib/map/RecenterButton`): a Map control at the top right of
  the map, shown only once the loop (or the walker) has left the view.
- **Illustrated map** (`features/walk/HomeMap`, T34): the hero of Walk and of
  the first-run intro. An inline SVG drawn only in the map tokens
  (`map-land` ground, `map-park`, `map-wood` and `map-water` shapes, `map-road`
  roads on `map-road-casing`) with the route style on top: a berry `route` loop
  on its `route-casing`, a `primary` start dot, and two dog pins (water, bin)
  as in the map style. It sits in a `radius-lg` box with no border or shadow,
  fills it edge to edge (cropped, never stretched), and is decorative
  (`aria-hidden`). The loop draws itself once over 1.6s (`ease-in-out`);
  reduced motion shows it drawn. Variants: `loop` (home, intro step 1),
  `square` (intro step 2: a faint ~500 m grid with one square picked out in a
  3px `accent` outline, no fill, since the accent is never a large fill) and `start` (intro step 3: the
  `route` position dot in the middle, ringed, no loop). It is not a real map: no
  tiles, no location.

---

## 8. Share cards (story-sized, 1080 × 1920)

- **Graphic style:** `primary` (#14532D) background, white route with a
  `primary-lip` casing. Walk time in Nunito 900 at 200px; stats line in
  Figtree 600; Teemo sticker with outline; "offlead" wordmark and date at the
  top.
- **Photo style:** the user's photo full-bleed, with a bottom gradient
  `rgba(12,20,16,0) → rgba(12,20,16,.7)` for legibility; white route and
  stats on top.
- **Delivery:** the full 1080 × 1920 card goes through the system share sheet
  (Instagram, WhatsApp and the rest all appear in it), or is saved as an image.
  There is no Instagram-specific path and no sticker version.
- **Layouts:** swipe between 3 (route-hero, stats-hero, Teemo-hero).
- Rendered with Canvas 2D after fonts load, never by screenshotting the DOM.
- **Empty bands.** Every layout leaves the top 250px and the bottom 300px of
  the card empty (Instagram's own UI sits there). On the summary the card's
  controls sit over those bands as page elements; they are never drawn into
  the image.

### The summary is the card (S1, SPEC J3)

One column (max 560px, the usual gutter), top to bottom:

1. **Header:** Teemo `celebrate` (72px), then "Walk done" (`display-l`) over
   the line "41 minutes, 2.9 km, and one very happy dog." (`body`,
   `text-muted`). The close button sits at the top right: a 48px circle, no
   fill (`surface` on hover), a 24px Phosphor `X` in `text`, named "Close"; it
   goes back to Walk. The words keep at least 12rem: with large text they
   wrap under Teemo instead of squeezing into a column beside him.
2. **The card:** the live share card, centred, `radius-lg`, 9:16, as tall as
   `min(60svh, 640px)` allows within the column (so on a 375 × 812 phone about
   270 × 480px). It is the renderer's 1080 × 1920 canvas scaled down: what the
   walker sees is exactly what is shared. The three layouts sit side by side
   in a snap scroller (swipe; the arrow keys; the dots). Under it, 3 dots in
   48px targets: `border-strong` 8px dots, the current one a 24 × 8 `primary`
   pill (shape and colour). Over the card, in its empty bands, in the card's
   own colours so they read the same in light and dark (their focus ring is
   `share-ink` with a 6px `share-scrim` halo: `accent` on pine is under 3:1):
   - **Heart** (top right, 8px in): a 48px circle of `share-scrim` at 40%
     with a 24px `share-ink` Phosphor `Heart`, `regular` when not saved and
     `fill` when saved. A toggle named "Save loop" (`aria-pressed`).
   - **Add a photo** (bottom centre, 16px up): a pill, `share-ink` fill,
     `share-bg` label (Figtree 600, `small`) with a 20px `Camera`, 40px tall
     in a 48px target. With a photo it reads "Change photo", and beside it a
     40px circle in the same colours with an `X`, named "Remove photo".
3. **Achievement chips** (when there are any) and the stats line: chips
   centred and wrapping, 8px apart. A chip is a static pill (not a button):
   `primary-soft` fill, `primary` label (Figtree 600, `small`), a 16px
   Phosphor glyph in `fill` weight: `Star` first walk, `Tree` new parks,
   `Footprints` longest, `Leaf` greenest; it grows in height when its label
   wraps. A list named "Highlights". Under them, one `small` `text-muted` line,
   centred: "Passed 3 parks · steps are estimated" (or "Steps are estimated
   from your pace." when no park was passed). No grey tiles.
4. **Actions:** "Share to stories" (primary, `ShareFat`), then "Save image"
   (secondary, `DownloadSimple`), full width, 8px apart; a status line under
   them for "Image saved.", "Saved to favourites." and failures.
5. **"Save anyway?"** (walks under 5 minutes, after the heart): a `surface`
   panel under the dots with the heading, the line, "Save anyway"
   (secondary) and "Not now" (quiet). Focus moves to its heading, and back to
   the heart when it closes.
6. **The off-lead question**, as before, last.

Screen readers meet: the heading and line, Close, the card (a slider named
"Card preview" whose value is "Route layout, 1 of 3" and whose description
reads the card's numbers), the heart, the photo control, the dots ("Route
layout", "Stats layout", "Teemo layout", the current one `aria-current`), the
highlights, the stats line, the actions, then the question.

---

## 9. Voice and tone

**Warm and brief.** UK English, second person, plain words.

- At most one light dog joke per screen.
- Never guilt, never exclamation-mark spam, never "Oops!" on serious errors.
- Teemo can be referred to ("Teemo's sniffing out loops"); he doesn't speak
  in the first person.

| Moment               | Copy                                                                                                                                                    |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Home greeting        | "Morning! How long have you got?" ("Afternoon!" from 12:00, "Evening!" from 17:00, "Morning!" again from 4:00)                                          |
| Loading loops        | "Teemo's sniffing out loops near you…"                                                                                                                  |
| Loops ready          | "Three loops ready. Swipe or tap the dots to compare." (a line about what a loop passes, like a pond, only when it's true)                              |
| Only 2 loops found   | "Only two good loops from here. Try 30 or 50 minutes for more."                                                                                         |
| Weak loops hidden    | "Only one loop here is worth walking. Try 30 or 50 minutes for more."                                                                                   |
| No good loops        | "No great loops from here yet. Try a different time, or start from the nearest park."                                                                   |
| Loop starts away     | "Starts 220 m away" (on the loop card, only when the loop's nearest point is more than 150 m from you)                                                  |
| Mapped dog rule      | "Mapped rule: dogs on lead on part of this loop. Check the signs." (under "Passes …"; from OSM's `dog=leashed`)                                         |
| Open access land     | "Dogs on a lead here. Part of this loop crosses open access land. Check signs on the day." (full banner in About this loop)                             |
| Off-lead badge       | "Off-lead likely" plus an "Estimate" label (tooltip: "Based on park size and distance from roads. Walkers' reports make it better.")                    |
| Start                | "Start walk"                                                                                                                                            |
| Off route            | "Back this way"                                                                                                                                         |
| Way home             | "Find a way home from here"                                                                                                                             |
| Way home, spoken     | "You can find a way home from here." (said once when the offer appears; screen-reader only)                                                             |
| Map did not load     | "The map didn't load." with "Try again" (in the loops sheet, where it can be seen)                                                                      |
| Way home offer       | "It follows your loop back to the start. We keep recording." with "Find a way home from here" / "Not now"                                               |
| Way home found       | "Heading home" · "1.2 km to the start, about 17 min. We’re still recording." with "Back to the loop"                                                    |
| Way home, straight   | "About 320 m of it is a straight line, so pick a safe way across." (only when part of the way crosses unmapped ground)                                  |
| Off route, spoken    | "You are off the route. The arrow points back." (once per episode, with "The route is about 90 m away." on screen)                                      |
| Walk done            | "Walk done. 41 minutes, 2.9 km, and one very happy dog."                                                                                                |
| Save loop            | The heart, "Save loop" · "Saved to favourites." · "Removed from favourites." · under 5 min "Save anyway?" with "Save anyway" / "Not now"                |
| Highlights           | "First walk" · "1 new park" / "3 new parks" · "Longest walk this month" · "Greenest walk this week" (only when true; at most 3)                         |
| Stats line           | "Passed 3 parks · steps are estimated" · no parks: "Steps are estimated from your pace."                                                                |
| Card photo           | "Add a photo" · "Change photo" · "Remove photo" · picker closed: "No photo picked. The graphic card works on its own."                                  |
| Off-lead question    | "Was off-lead OK in Clapham Common?" with Yes / No / Not sure                                                                                           |
| Report thanks        | "Thanks, that helps the next walker."                                                                                                                   |
| Report, park full    | "Plenty of walkers have answered for this park today. Thanks all the same." (replaces the question; the park isn't asked about again today)             |
| Share                | "Share to stories" · "Save image" · "Close" (the X that replaced "Done")                                                                                |
| Location refused     | "No problem. Type a postcode and we'll start from there."                                                                                               |
| Location off         | "Location's switched off. Turn it on and we'll find you, or type a postcode instead." with the button "Open location settings" (Android)                |
| No signal            | "No signal. Teemo can't sniff out loops offline. Try again when you're connected."                                                                      |
| Routing busy         | "Busy morning. Try again in a minute."                                                                                                                  |
| GPS weak             | "GPS is weak here. We'll keep recording."                                                                                                               |
| Resume a walk        | "Resume or save your walk?" with "Resume walk" / "Save walk" / "Delete this walk"                                                                       |
| End a walk early     | "End the walk early?" "You're 30% of the way round. Ending now saves the walk as it is." with "Keep walking" / "End walk"                               |
| Screen stays on      | "Keep this screen on. Your browser can't record with the screen off, so we'll keep it awake while you walk." (web build only: dev and e2e; decision 74) |
| Empty history        | "Your walks will live here." with the button "Find a walk"                                                                                              |
| Dog spots not mapped | "No dog spots mapped along this loop yet." (true whether the area has no data or this loop passes none; 2026-10-30)                                     |
| Delete all data      | "Delete all walks? This can't be undone." with "Delete everything" / "Keep my walks"                                                                    |
| Updated, recording   | "Offlead was updated. Tap to reload." (a banner, shown only while a walk is recording; the app never reloads under a walker)                            |
| Screen did not load  | "That screen didn't load." "Offlead may have been updated. Reload to get the latest." with "Reload"                                                     |

**GPX export copy** (decision 55; auto signed off): a quiet button on the walk detail,
below "Walk this loop again": "Export walk (GPX)". In Settings, a section "Export your
walks" between "About Offlead" and "Your data": "Save your walks as a GPX file to keep a
copy, or to open them in another app. The file is made on this phone, and it shows each whole route, including where you started and finished." with the secondary
button "Export all walks (GPX)" ("Making the file…" while it works). No walks: "No walks to
export yet. Finished walks will show up here." Failure (both places): "Couldn't make the
file. Try again." There is no success line: the browser's download bar or Android's share
sheet is the confirmation. Files are named `offlead-walk-2026-10-29.gpx` and
`offlead-walks-2026-10-29.gpx`.

**Walking pace in Settings follows the Distance setting** (PACE-UNITS; auto signed off): with
Kilometres the manual fields stay "Metres per minute" and "Metres per step" (72 and 0.7). With
Miles they read "Miles per hour" (one decimal, 72 m/min shows as 2.7) and "Inches per step"
(whole number, 0.7 m shows as 28). Storage is still metres; switching units converts what is in
the fields, and saving without a change keeps the stored value exactly. The error names the
limits in the shown units, derived from the stored ones and rounded inwards: "Pick 40 to 140
metres per minute and 0.4 to 1.1 metres per step." in kilometres, "Pick 1.5 to 5.2 miles per hour
and 16 to 43 inches per step." in miles. The way-home card follows the setting too: "0.8 mi to the
start, about 17 min." and "The route is about 0.05 mi away." (under a tenth of a mile it shows
two decimals, because the nudge begins at 40 m).

**Stale-chunk recovery copy** (needs founder sign-off): after a deploy, an open tab
reloads itself once to pick up the new version. The two lines above only appear when
it must not reload (a walk is recording) or the reload did not fix it. "Updated" is
the plain word for what happened; neither line apologises or blames the walker.

**Copy changes from decision 67, the way home on the phone** (auto signed off): the way home is
worked out on the phone at once, round the loop the shorter way, so it can't be slow or fail.

- **Removed:** "Finding a way home…" (loading) and "Couldn’t find a way home just now. Check your
  signal and try again." with "Try again" (failed): neither can happen now.
- **Way home offer:** "We keep recording while we look." became "It follows your loop back to the
  start. We keep recording." There is no looking any more, and it says what the way will be.
- **Way home found:** "1.2 km to the start." gained the time, "about 17 min", at the walker's pace.
- **Way home, straight (new):** when the walker is more than 150 m from the loop (or the walk began
  that far from it, with no track to follow), that part is a straight line; the card says so, and
  how long it is, so nobody follows it through a fence.

**Walking to and from a loop that starts away, and the way home on a free walk** (D67
walking; auto signed off):

- **Walking out to the loop and back from it says nothing.** Until the walker joins the loop
  there is no "Back this way"; once the loop is done (within its last 100 m), the walk back to
  where they began has no nudge, haptic or way-home offer either. The walk still ends itself
  within 30 m of where it began. A walker who leaves the loop part way round is still nudged.
- **Way home on a free walk** (new): a free walk has no loop to stray from, so a quiet button
  "Way home" sits under Pause and End walk once the walker is 100 m from where they began (it
  goes again within 60 m). It shows "Heading home" with the new line "It goes back the way you
  came." above the usual "1.4 km to the start, about 17 min. We’re still recording." The way is
  their own track, reversed, joined where it first passed them. The button then reads "Hide the
  way home" and hides it again; the card has no "Back to the loop". Arriving ends the walk, as
  the way home does on a loop.

**Copy changes from the T26 accessibility fixes** (need founder sign-off):

- **Loops ready:** "Swipe to compare." became "Swipe or tap the dots to compare."
  (M11). The meaning is the same; a swipe was the only instruction, and the
  dots, which are buttons, are the way for anyone who cannot swipe.
- **Loops ready, extra line** (needs founder sign-off): under the ready line, only when
  the map data names a place the shown loop passes that its name doesn't already say,
  "Passes Mount Pond." or "Passes Mount Pond and Eagle Pond." (at most two, water first).
  Nothing is shown when the data can't tell.
- **Way home, spoken** (S6): the offer replaced the "off the route" text and was
  silent to a screen reader. It is now announced once.
- **Map did not load** (S3): "No signal. Teemo can't sniff out loops offline" is
  wrong when the loops loaded and only the map chunk failed. The loops sheet says
  the short line above and keeps the old line for screens with no sheet.
- **Spoken only:** the map's description ("Route of 2.9 km, 84% green." on Loops;
  "The loop is 2.9 km. You have walked 42% of it." on Walking) and the names of
  regions that scroll ("Notices", "Loop options, scrollable").
- **Spoken twice, now once** (S6 leftovers, M10; marked for sign-off, no new words):
  the Loops status line, the battery-saver warning, the off-lead thank-you and
  "Couldn't send that. Try again." and the share composer's "No photo access..."
  line are now also written into hidden live regions that stay on the page. The
  words are the existing ones. The phone's zoom buttons reuse "Zoom in", "Zoom
  out" and the group name "Map zoom".

**Copy added for the decision 67 review, a park full for the day** (auto signed off): the
Worker takes 20 off-lead reports a park a day from everyone. A report past that used to show
"Couldn't send that. Try again.", which is wrong: nothing failed, and trying again can't help
today. The Worker now answers 409 and the app counts the park as reported today, replacing the
question with "Plenty of walkers have answered for this park today. Thanks all the same." in the
thank-you line's style. No apology, and no "try again".

**Copy added for decision 67** (auto signed off): loops are planned round the walker's
~500 m grid square, never their position, and each loop starts at its point nearest the
walker. When that point is more than 150 m away, the card says so under the loop's name:
"Starts 220 m away" (`small`, `text-muted`; metres rounded to 10, or miles in miles). Nothing
is shown when the loop starts where you are.

**Copy added for the release test, Location switched off at the start of a walk** (auto
signed off): with the phone's Location switch off (the app may still use location), starting a
walk said "We couldn't start recording. Your phone would not give us a location just now.",
which sends the walker to wait for nothing. It now says "Location's switched off" (as the goal
screen does) with "Offlead needs it to record your walk. Turn it on, then try again." and the
buttons "Open location settings" / "Try again" / "Back" in the app (coming back from the
settings tries again by itself). A browser can't open the phone's settings, so the web build
(dev and e2e only; decision 74) says "Offlead needs it to record your walk. Switch Location
on in your phone's settings, then try again." with "Try again" / "Back".

**First-run intro and the fuller Walk screen** (T34; needs founder sign-off): three steps
on a full screen (no tab bar), each with the illustrated map above the words (two thirds of
the spare height, 176 to 360px, as on Walk: taller crops the drawing; the buttons sit at the bottom), a quiet "Skip"
at the top right and a "1 of 3" marker (dots, with "Step 1 of 3" for screen readers). A step
slides in 24px and fades over `dur-screen` (reduced motion: a 150ms fade), and focus moves to
its heading.

- **Step 1:** "Walks that fit your morning" · "Say how long you've got. Teemo sniffs out
  three loops near you, through parks and green paths, with water and bins on the way." ·
  "Next".
- **Step 2:** "Where you are stays with you" · "To find loops, our server only sees a map
  square about 500 m across, and roughly how far you want to go. Your exact spot and your
  walks stay on this phone." · "Next". (Decision 67; the policy says the same at length.)
- **Step 3:** the location explainer as on Walk: "Where are you starting from?" · "Offlead
  uses your location once, to find loops that start near you." · "Use my location" /
  "Type a postcode instead".
- **Walk, privacy line:** under the chips, in `small` `text-muted` with a Phosphor
  `LockSimple` (20px): "Loops are planned round a ~500 m square. Your walks stay on this
  phone." It hides while the explainer or postcode field is open.
- **Walk layout:** the illustrated map (with Teemo standing on it, bottom left) takes the
  height the controls leave, at least 176px and at most 360px; then the greeting
  (`title` on phones, `display-l` from 480px, as before), the toggle, the chips and the privacy line, 24px apart. The chips share
  the row's width and wrap when the text is large.

**Copy changes from S1, the summary as the share card** (approved by the owner, 2026-10-31): "Share
your walk" (a button that opened the composer) and "Share" became one primary "Share to
stories"; "Save loop" is now the heart's name, and it can take the loop out again
("Removed from favourites."); "Done" is the close (X), named "Close". New: the four
highlight chips, the stats line (the old "Steps (estimated)" tile's caveat, kept), and
the photo lines. "Pick a photo to use as the background." is gone: the photo style now
starts only once a photo is picked. Closing the picker no longer hides the photo option
("No photo access…" stays for a refused permission); it says "No photo picked. The
graphic card works on its own." instead.

**Do:** use verbs on buttons ("Start walk", "Save image"); give numbers with
units; say what happens next.
**Don't:** use jargon ("geolocation", "API", "sync failed"), apologise in
errors, or stack two jokes.

---

## 10. Brand site: "the living map" (SPEC F12, decisions 74 and 81)

> **Status (2026-11-01, V6):** this section is the **approved design, and it is built** (V3 to V6).
> The owner rejected the X2 site (the three.js diorama) and approved the V1 mock-up in
> `docs/evidence/V1/` (decision 81; the reasoning is in `tasks/site-vision.md`); the checks are in
> `docs/evidence/V6/`. Google's official badge is not in yet: the buttons read "Coming soon to
> Google Play" until `PLAY_LIVE` and `PLAY_BADGE_SRC` are set (`apps/web/brand/src/config.ts`).
> What was settled while building: reduced motion runs the map still (not the poster); the poster
> stands in for save-data, no WebGL and weak devices; a screen from test data is labelled as an
> example; the "Dog spots" card waits for a real screen with pins.

The website is a brand page for the Android app, not an app. It shows what
Offlead does and sends people to Google Play. It uses **the same design
system as the app**: the tokens in §1 (light and dark follow the system),
Phosphor icons, Teemo in 2D, the voice in §9, and the route styling. Nothing
on it is a new colour, font or character. The motion is its own (below).

**Look:** a calm, precise, full-bleed product site. The hero is a living
map of a real park, where a berry loop draws itself. Below it, real app
screens tell the story at large scale, in layouts that change from section
to section. The page ends on a solid footer. It should feel like a cool
morning in the park, presented like a premium product: lots of space, very
large type, the app's greens, and the berry route as the one bright colour.
It is friendly through the words and Teemo's cameos, never through toy
shapes. **Never:** a 3D toy world, boxed panels over a moving scene, the
same two-column layout repeated, or bounce.

### Page structure

One page with a fixed navbar. Its anchors are How it works · Features ·
Privacy · Pricing.

| #   | Section                    | Layout                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Words (§9 voice)                                                                                                                                                                                                    |
| --- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| —   | **Navbar**                 | Fixed, 68 px (60 px under 900 px). Left: Teemo's mark and the "offlead" wordmark (Nunito 900). Middle: the four anchors. Right: the Play button. Transparent over the hero; once scrolled, `bg` at 80% (95% under 900 px, so text never shows through the wordmark) with a 14 px backdrop blur and a `border-subtle` hairline. Under 900 px: wordmark, Play button and a 44 px menu button that opens a full-screen overlay with the anchors in display type.        | —                                                                                                                                                                                                                   |
| 1   | **Hero** (100svh)          | The full-bleed living map (below). Headline left-aligned on desktop, at the top on phones; a sub-line; the 20 / 40 / 60 min chips, which redraw the loop at that length; the Play button. A "Pause motion" button bottom left and a map note ("2.9 km loop · Clapham Common") bottom right. No phone and no box.                                                                                                                                                     | Kicker "Dog walks, sorted" · "A walk that fits the time you have." · "Say 40 minutes. Offlead finds three green loops from your door, and shows where dogs can likely run off-lead."                                |
| 2   | **How it works** (pinned)  | 320vh tall. One large phone (`min(76svh, 820px)`) is sticky in columns 2 to 5; three steps sit in columns 7 to 12 and the active one opens as you scroll, with the phone's screen crossfading (home, loops, walking) and a thin `route` progress bar. **Not pinned on phones** (under 900 px, owner 2026-11-02: three screens of scrolling for three steps): the heading, the phone (`min(64svh, 560px)`, home screen) and all three steps simply follow each other. | "Three taps to a better walk." 1 "Tell it the time." 2 "Pick one of three loops." 3 "Pocket the phone."                                                                                                             |
| 2b  | **Why variety** (big type) | Straight after How it works, styled like Privacy (pine field, one big headline, three facts in a row). Decision 83: loops that repeat the past week's walks drop down the list (`variety.ts`), the Duranton and Horowitz (2019) nosework study linked by DOI, and walks that fit the time.                                                                                                                                                                           | Kicker "Why variety" · "New paths, new smells." · "Same time, a different walk." · "Sniffing is good for dogs." · "Walks to fit the day."                                                                           |
| 3   | **Features** (bento)       | On `surface`. Twelve columns; cards of 7 + 5, 5 + 7 and 6 + 6, each with a real crop of the UI (not a whole phone) at about 1.1 to 1.3 times phone size, placed differently per card: inset, centred, bleeding off a corner, a pair, a rotated light and dark pair. Unlock features carry a small "Unlock" tag in `accent`. On phones the cards stack and each crop sits under its text.                                                                             | "Everything a dog walk needs." Cards: Off-lead spots · Loop options · Never lost · Dog spots on the map · Full history and Stats · Light, dark and large text (the Unlock cards use the feature names, decision 82) |
| 4   | **Share** (colour field)   | Full-bleed `primary` field in light (`primary-soft` in dark). Copy in columns 1 to 5; three share-card layouts fanned in columns 7 to 12.                                                                                                                                                                                                                                                                                                                            | "Share the walk, not where you live." · "The first and last 200 m are cut."                                                                                                                                         |
| 5   | **Privacy** (big type)     | Full-bleed dark field in both themes: the dark `bg` in light; in dark, `bg` mixed with 40% black (`#070D0A`), so it stands apart from the sections around it. One headline up to 9 rem, then three short facts in a row under a hairline (stacked on phones).                                                                                                                                                                                                        | "Your walks stay on your phone." · No account. · No ads, no tracking. · A rough square, at most.                                                                                                                    |
| 6   | **Pricing**                | Two columns: Free on `surface`, Offlead Unlock on `primary-soft`, each with a short list (the D1 table, shortened). The price is "£4.99 on Google Play", from one constant (`UNLOCK_PRICE` in `config.ts`).                                                                                                                                                                                                                                                          | "Free to download. One optional unlock." · "One payment. Yours for good. No subscription."                                                                                                                          |
| 7   | **Finale** (100svh)        | The living map again, at dusk in both themes (the map only: no loop, no walker). Teemo on his mint disc (§7), the headline, the Play button, and a QR code on screens with a mouse.                                                                                                                                                                                                                                                                                  | "Free to download." · "Teemo works for biscuits." (the one joke)                                                                                                                                                    |
| —   | **Footer**                 | A solid `surface` block, always last, with nothing behind it. Small links: Privacy policy · Terms · Map data credits (OpenStreetMap, ODbL) · © 2026 PropaApps and the PropaApps mark (§6). Then an oversized "offlead" wordmark across the full width in `primary`. **No email address** (decision 81).                                                                                                                                                              | —                                                                                                                                                                                                                   |

`/privacy/` and `/terms/` get the same navbar (anchors point back to `/#…`)
and the same footer. The footer reaches the bottom of the window on a short
page too: `body` is a flex column with `min-height: 100svh`, `main` grows,
and the footer comes last.

### Layout and type

- **Grid:** 12 columns, a 24 px column gap, side gutters of
  `clamp(16px, 4vw, 64px)`, content up to 1280 px. Sections are full-bleed;
  their vertical padding is `clamp(96px, 14vh, 200px)`. One breakpoint
  matters: 900 px (navbar, how-it-works, bento and fan change layout there).
- **Display type: Figtree 700**, tracking −0.035em, `text-wrap: balance`.
  Nunito stays for the wordmark only (900): at hero size its rounded letters
  read as childish (V1 compared both).

  | Role    | Size                                                 | Line height |
  | ------- | ---------------------------------------------------- | ----------- |
  | Hero h1 | `clamp(2.875rem, 7.2vw, 8rem)`                       | 0.94        |
  | Privacy | `clamp(2.75rem, 8.2vw, 9rem)`                        | 0.92        |
  | Finale  | `clamp(3rem, 8vw, 8.5rem)`                           | 1           |
  | h2      | `clamp(2.25rem, 5.2vw, 5.25rem)`                     | 0.98        |
  | h3      | `clamp(1.375rem, 1.9vw, 1.75rem)`, −0.02em           | 1.12        |
  | Lede    | `clamp(1.125rem, 1.45vw, 1.375rem)`, `text-muted`    | 1.5         |
  | Body    | Figtree 400, 19 px from 900 px, 17 px below          | 1.55        |
  | Kicker  | Figtree 600, 13 px, +0.14em, uppercase, `text-muted` | 1           |

- **The phone frame** is a flat, near-black bezel (padding about 0.7vw,
  radius `clamp(28px, 3.4vw, 48px)`) at 9:16, shown big, never as a
  thumbnail. Every screen comes in a light and dark pair and follows the
  theme.
- **Buttons:** pills, at least 48 px tall (chips and small controls 44 px).
  The Play button is `text` on `bg` (inverted), with "Coming soon to" or
  "Get it on" over "Google Play".

### Colour rhythm

The §1 tokens only. Light: hero `bg` (the map in `primary-soft` greens) →
how it works `bg` → features `surface` → share `primary` → privacy dark →
pricing `bg` → finale at dusk → footer `surface`. Dark: the same order on
the dark tokens, with share on `primary-soft`. The `route` berry is kept for
the loop, the progress bar and the kicker's dash; `accent` for focus and the
Unlock tag.

### The living map (hero and finale)

- **One canvas per section**, behind the hero and behind the finale only. It
  is never fixed behind the page, so it can never show under the footer.
- **Raw WebGL2, no three.js.** One full-screen fragment shader samples a
  baked mask of the park (R green, G water, B built-up), blurred in the
  shader, and draws: soft greens and water, a faint built-up texture,
  slowly drifting contour lines, a soft light under the pointer, film grain,
  and a fade towards the headline side (towards the top on phones, from the
  edges in the finale).
- **SVG on top** draws the footpaths (16% `text`, 1 px) and the loop:
  `route` at 5 px over a `route-casing` at 10 px, with a soft 22 px glow,
  drawn in with `stroke-dashoffset` over 2.4 s. A green start dot pulses
  three times. The canvas and the SVG share one metres-to-pixels transform,
  so they never drift apart.
- **The data:** Clapham Common (a public London park, as in the fixtures),
  from OpenStreetMap. A script in `pipeline/` bakes the mask (WebP, about
  1024 px wide, 40 KB or less) and a JSON of the paths, the start and the
  three loops, which come from Offlead's own router for that start. The
  footer credits OpenStreetMap (ODbL).
- **The chips** swap between the three loops (20, 40 and 60 min); the loop
  undraws and draws again, and the map note shows its length.
- **Teemo walks the loop** on his mint disc (§7), one lap a minute. Paused,
  he waits part-way round.
- **Theme:** light is a morning (mint and cream greens on white); dark is
  night (deep pine, faint contours, a glowing berry line). The finale is
  always dusk.
- **Cost and care:** pixel ratio capped at 1.5; rendering stops when the
  section is off screen or the tab is hidden; the first frame is drawn at
  once, without waiting for an animation frame.
- **Poster:** a pre-rendered WebP of the hero's first frame in each theme
  paints first. It is the LCP image, and it stays as the whole hero (with
  the SVG loop drawn, still) under reduced motion, without WebGL, with
  save-data, and if the shader fails to compile.

### Motion: calm and precise

The app keeps its springy "more" level (§5). **The site does not:**
marketing motion should feel smooth and expensive.

- **One curve:** `cubic-bezier(0.16, 1, 0.3, 1)` (expo out). Reveals take
  0.9 to 1 s, hovers and state changes 0.3 s, the loop 2.4 s. **No springs,
  no overshoot, no bounce, no wobble.**
- **Headings** reveal word by word, each word sliding up out of a mask,
  32 ms apart. Paragraphs fade and rise 14 px. Images settle from a scale
  of 1.04.
- **Bento cards** lift 2 px and their crop moves a few pixels on hover, only
  where `hover: hover`.
- **Scroll-linked:** the pinned how-it-works scene (plain CSS
  `position: sticky` and a small rAF progress loop). **Native scroll only:**
  no smooth-scroll library and no hijacking, so the keyboard, anchors and
  Android Chrome behave normally.
- **Content is never hidden waiting for an animation.** Reveal classes are
  added only by JS, only to elements below the fold, and **not on phones**
  (under 900 px only the hero plays: a quick flick otherwise landed on blank
  space). With no JS, everything is there.
- **Pause motion:** the hero's button stops the map, the walker and the
  pulse (WCAG 2.2.2). Under `prefers-reduced-motion` the page starts paused,
  there are no reveals or scroll-linked motion, and changes crossfade at
  0.2 s at most.

### Real screens, not mock-ups

Every phone and crop shows the actual app: bare 9:16 renders of the app on
London fixture data, in light and dark, from
`apps/web/e2e/play-screenshots.spec.ts` into `apps/web/brand/assets/<theme>/`
(no real walk, place or home street appears). The page never promises
something the app doesn't do. Off-lead badges are always labelled as
estimates (§9), and Unlock features carry the Unlock tag.

### Google Play button

Google's official badge, unmodified, with its clear space, as the one
primary action: in the navbar, in the hero and in the finale. Its link is
the listing
(`https://play.google.com/store/apps/details?id=app.offlead&referrer=utm_source%3Dsite`)
from one constant. Until the listing is live the button is a
"Coming soon to Google Play" pill that explains itself in text, never a dead
link. Screens with a mouse also get a QR code to the same URL in the
finale; phones never do.

**Live since 2026-11-19** (`PLAY_LIVE = true`): the badge is Google's English
PNG (`brand/assets/google-play-badge.png`, 646 × 250), which carries its own
clear space, so it gets no extra padding: 60 px high in the navbar, 84 px in
the hero and finale, 64 px in the hero on a phone (so it shares a row with
"How it works"). The `MobileApplication` JSON-LD carries the listing as its
`installUrl` and `downloadUrl`.

### The film ("See it in 30 seconds")

A section after How it works plays the 30-second promo (`promo/`, brief in
`tasks/promo-video-prompt.md`): a plain 9:16 frame with rounded corners and no
phone bezel (the video already shows the phones), native controls,
`preload="none"` with a WebP poster, so nothing downloads until someone
presses play, and English captions (`public/promo/offlead-promo.en.vtt`). The
file is the 720 × 1280, 30 fps copy (about 1.9 MB), self-hosted (`media-src
'self'`); the 1080 × 1920 master is for YouTube and the Play listing.

### Performance budget

The app's 150 KB first-load rule is separate.

- HTML, CSS and the first JS at **60 KB gzip or less**.
- The map module (shader and loader) plus the mask and loop data, loaded
  after first paint, at **about 50 KB or less**.
- **LCP 2.5 s or less** on a mid-range phone on 4G (the poster).
- The poster at **60 KB or less** per theme.
- **CLS under 0.05**: the poster and the canvas take the same box.
- **Lighthouse mobile:** performance 90 or more, accessibility 100.
- Fonts self-hosted and preloaded (`font-display: optional`); no remote
  fonts, CDN scripts or embeds.

### Accessibility

The canvases and the map SVG are `aria-hidden`; every word is real HTML in
reading order; headings form one outline; a skip link goes to the content.
The chips are toggle buttons (`aria-pressed`). The navbar, the menu overlay
(focus moves into it and back; Escape closes it) and every link reach by
keyboard with a visible `accent` focus ring. Contrast follows §1, also over
the map (its fade keeps text on near-`bg`). Text scales to 200%. No content
lives only in the map. No flashing. axe in light, dark, reduced motion and
no WebGL.

### Privacy

No cookies, no analytics scripts, no forms, no third-party requests. Installs
from the site are counted by Play Console through the `referrer` tag, not by
us. The footer links to the privacy policy and the terms; the contact email
is in the privacy policy, not on the page (decision 81).

---

## 11. Offlead Unlock (paywall)

> **Decision (2026-11-01, U3 review):** the paywall is a **centred modal**, not
> a bottom sheet: a lazy-loaded React Aria `ModalOverlay`/`Modal`, at most
> 420px wide, scrolling past 85svh (`PaywallSheet.tsx`; the component keeps its
> name). The text below describes the modal as built. A bottom sheet would
> need snap points and gestures for no gain: the paywall is short, shown
> rarely, and a modal reads the same at 200% text.
>
> **Status (2026-11-01):** known differences from the text below: Teemo is 72px
> beside the headline, `idle` then `celebrate`, not 120px `rest` on a mint
> disc; there are no snap points. **Decided in X1 (2026-11-01) and approved by the owner (2026-11-01, decision 78): the modal
> stays.** Only its middle (headline, feature cards, ticks) scrolls past 85svh;
> the price button, the price note, Restore, Not now and Terms are pinned below
> it and always on screen, at 200% text too. Feature cards are never cut
> vertically. Real component previews in the carousel are left to X3.

A single non-consumable in-app purchase, `offlead_unlock`, at £4.99, sold
through Google Play Billing only. No accounts, no ads, no subscription, no
web checkout. Restore via the Google Play account that made the purchase.

### Principles

- **Never on first launch.** The intro and the first few walks are fully
  free; the paywall never blocks onboarding.
- **Never during a walk.** The sheet is never shown while a walk is
  recording.
- **Never a push notification.** There is no push notification for the
  paywall.
- **Appears only on tapping a locked control** (or from Settings). Every
  locked feature shows a small pill "Unlock" with a Phosphor `Lock` glyph
  (a **lock chip**). The control works as normal; it is not greyed out.
  The lock chip has an accessible name: "`<feature>`, locked. Opens
  Offlead Unlock."
- **One summary nudge after walks 3, 10 and 25**, at most one per 14 days,
  never again after two dismissals: "Enjoying it? Full history keeps every
  walk, not just the last 5."

### One name per feature

Each locked feature has one name, used the same in the app, the paywall, the
website, the Play listing and the screenshots: Off-lead spots, Loop options,
Share cards, Full history, Stats, Unlimited places, GPX export, Loop links.
The paid product is always "Offlead Unlock"; the chip and the screenshot tag
say "Unlock".

Every lock message follows one pattern:
`<Name> comes with Offlead Unlock` ("come" for the plural names: Off-lead spots, Loop options, Share cards, Stats, Unlimited places, Loop links; `comesWith` in `unlockStrings.ts`). For example: "GPX export comes with
Offlead Unlock.", "Full history comes with Offlead Unlock: every walk, not
just your last 5.", "You've saved your 3 free places. Unlimited places come
with Offlead Unlock.", "Stats come with Offlead Unlock." When the paywall
opens from a lock, it shows `<Name> comes with Offlead Unlock` above the
headline.

### The lock chip

- A small pill (same height as other chips, ~40px) with `surface` fill,
  `text` label "Unlock" in Figtree 600, and a 16px Phosphor `Lock` glyph
  in `fill` weight, beside it.
- On the summary card: the photo button and a chip under the layout dots on
  layouts 2 and 3. The heart has no chip; with 3 favourites already, tapping it
  opens the paywall.
- On Walk: appears on off-lead badges, dog-spot pins, loop options buttons.
- On Walking: appears on loop option buttons (well-lit, paved, hot day,
  fewer likely meeting points). Way home is never locked.
- On History: appears on the "View all" button (beyond 5 walks) and the
  stats tab.
- On Stats: appears on the screen header. The free Stats tab (X1, kept by the owner: decision 79) shows this
  week's own walks, distance and time, then one card saying what Unlock adds
  (month and year, averages, the map, favourite spots, new parks).
- On Settings: appears on GPX export buttons and send-a-loop links.
- On History detail: appears on the "Save places" button (beyond 3).
- **Locked features shown working, not greyed out.** Tapping a locked
  control opens the paywall sheet; the control itself remains fully
  interactive.

### The modal (top to bottom)

1. **Teemo** (72px, `idle`, `celebrate` on success) beside the headline.
2. **Headline:** "Unlock all of Offlead" (`subtitle`, Nunito 800).
3. **Sub-headline:** "One payment. Yours for good. No subscription."
   (`body`, `text-muted`).
4. **Feature row:** a swipeable row of cards, one per locked feature, each
   a name and one line (no live previews, no dots). It opens on the
   feature the user tapped. No autoplay.
5. **"Everything included"** list of 6 ticked rows:
   - Off-lead spots: where dogs can likely run off-lead
   - Loop options: well-lit, paved, hot day, fewer likely meeting points
   - Share cards: all three layouts and your own photo
   - Full history and Stats: every walk, by week, month and year
   - Unlimited places and favourite loops
   - GPX export and Loop links
6. **Price button:** full-width, `primary` fill, `on-primary` label
   "Unlock for £4.99" (Figtree 600, 16px), 52px tall, `lip-lg`. The price
   is read from Google Play at runtime. Accessible name includes the price:
   "Unlock for £4.99". Below it: "One-off payment. No account."
   (`small`, `text-muted`).
7. **Text buttons:** "Restore purchase" (quiet, `primary` label) and
   "Not now" (quiet, `primary` label), full width, 8px apart.
8. **Terms link:** "Terms" (quiet, `primary` label, underlined, with an
   external link arrow).

### States and copy

| State             | Headline                                | Body / button                                                          | Meaning                                                          |
| ----------------- | --------------------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Price loading     | "Unlock all of Offlead"                 | "Unlock" until the real price arrives (Play prices vary by country)    | Read the product price from Google Play                          |
| Purchasing        | "Unlock all of Offlead"                 | "Waiting for Google Play…" (button disabled, 3 bouncing dots)          | Google Play billing dialog is open                               |
| Success           | "Unlocked. Thank you, Teemo says woof." | "You're all set." (secondary, `DownloadSimple`)                        | Purchase confirmed; unlock everything                            |
| Pending           | "Your payment is pending"               | "We'll unlock Offlead as soon as Google confirms it." (quiet, "Close") | Google Play returned the purchase state `PENDING`                |
| Cancelled         | (no change)                             | (silent)                                                               | User cancelled the billing dialog; no state change               |
| Failed            | "That didn't go through"                | "You haven't been charged. Try again" (secondary, `ArrowClockwise`)    | Google Play billing returned an error; user has not been charged |
| Offline           | "Offlead can't reach Google Play"       | "Try again when you're connected" (secondary, `ArrowClockwise`)        | Network error during billing                                     |
| Restore found     | "Welcome back"                          | "Offlead is unlocked." (quiet, "Close")                                | A purchase was found on this Google Play account                 |
| Restore not found | "We couldn't find a purchase"           | "on this Google account. Try again" / "Not now" (text buttons)         | No purchase found on this account                                |
| Already unlocked  | "Unlocked. Thank you"                   | (price button hidden, "You're all set." shown)                         | The user has already unlocked (or restored)                      |

### Motion

Using the existing section 5 tokens (springy, small overshoots, staggered
entrances):

- **The modal rises** with `spring-enter` (600 / 36, ~3% overshoot, 90% in 113ms,
  300ms).
- **Cards rise** 8 px staggered 40 ms up to 3 (carousel items,
  `staggerMs(i, STAGGER_CARDS)`).
- **Tick rows** spring-pop staggered up to 6 (feature list,
  `staggerMs(i, STAGGER_ROWS)`).
- **One soft light sweep** across the price button once per sheet open,
  600 ms (`ease-out`).
- **Purchase moment:** Teemo celebrates (one hop on `spring-teemo`), lock
  chips turn into open locks (`LockOpen` glyph) and fade (on
  `dur-quick`), sheet closes after about 1.2 s (on `ease-away`).
- **Reduced motion:** crossfade only, no sweep, no confetti. The sheet
  crossfades over `dur-reduced` (150ms, opacity only); all other motion is
  disabled (no scale, no rise, no sweep).

### States (reduced motion)

| State              | Motion                                                                |
| ------------------ | --------------------------------------------------------------------- |
| Sheet open         | Crossfade over `dur-reduced` (150ms)                                  |
| Carousel cards     | Fade in (no rise, no stagger)                                         |
| Tick rows          | Fade in (no pop, no stagger)                                          |
| Price button sweep | No sweep                                                              |
| Purchase moment    | No Teemo celebration, no confetti; lock chips crossfade to `LockOpen` |
| Sheet close        | Crossfade over `dur-reduced`                                          |

### Accessibility

- **Focus moves into the sheet** when it opens (to the headline or the
  price button), and **returns to the lock chip** when it closes.
- **Escape and Back** close the sheet (to the cancelled state if
  purchasing, or the initial state if not).
- **Price in the button's accessible name:** "Unlock for £4.99".
- **Live region** for every state change (price loaded, purchasing,
  success, pending, cancelled, failed, offline, restore found, restore not
  found, already unlocked).
- **130% and 200% text:** the modal scrolls if its content is taller than
  85svh; no text is clipped.
- **No timers,** except that the paywall closes about 1.2 s after a
  successful purchase; every other state change is user-initiated or Google
  Play-driven, and the app never auto-advances.
