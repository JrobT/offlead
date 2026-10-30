# M1: screen transitions and the tab bar's gliding pill

Route changes now run as View Transitions (DESIGN.md §5, "Screens"):

- forward slides in 24px from the right;
- Back comes in from the left (on-screen Back, the browser's Back, Android back);
- a tab switch crossfades while the tab bar stays still and its pill glides on `spring-glide`;
- the walking screen rises 24px from the bottom.

The new screen fades in over `dur-screen` (a tab: `dur-base`) on `ease-out`; the old one fades out
over `dur-quick`. Under reduced motion every kind is a 150 ms crossfade and the pill jumps.
Browsers without View Transitions cut, as before.

## How

- `app/TransitionRouter.tsx` replaces `<BrowserRouter>`. React Router's own `viewTransition`
  works only with a data router, and the app uses the declarative one, so the transition starts
  where every navigation passes: the history listener. It names the kind on `<html data-nav>`,
  calls `document.startViewTransition`, and renders the new location inside it with `flushSync`.
  A query change on the same screen, and the navigations the gates make before the first screen
  has settled, render as before (a React transition, no View Transition).
- `app/navTransition.ts` picks the kind from where the navigation goes and how it got there (push,
  replace, or a POP with its delta). `navigateAs('back', ...)` is a hint for the one case the
  address can't tell: Back on a deep link, which replaces the screen with Walk. `useGoBack` and
  `AndroidBackButton` use it.
- `app/lazyScreen.tsx` replaces the `React.lazy` screens. The router fetches the destination's
  chunk first (`prepareRoute`, up to 400 ms) while the old screen stays up, so the new frame shows
  the screen, never an empty Suspense fallback. `React.lazy` alone suspends on its first render
  even when the chunk is already in.
- `styles/screens.css` holds the animations, plus `html { background: bg }` so the two half-faded
  frames never show white.
- `TabBar.tsx`: the `primary-soft` pill is now one shape behind the three items (`ol-glide`), placed
  from the active item's layout box. A resize (text size, rotation, the font arriving) moves it at
  once, with no glide.
- **Taps during a transition.** While a View Transition runs, Chromium hit-tests only `<html>`
  (checked: `pointer-events: none` on the pseudo-elements does not change this), so a tap would be
  lost. A `pointerdown` during one ends it (`skipTransition`), and the click that lands on `<html>`
  is passed on to the control under the finger. Keys are unaffected.

## Files

| File | What it shows | Fixed after looking |
| --- | --- | --- |
| `tab-mid-100ms--mobile-light.png` | Walk to Stats, 100 ms in: the screens crossfading, the tab bar still, the pill between Walks and Stats with the Stats label already `primary` | The first probe drew two pills, the old snapshot's and the live one, crossfading. The tab bar is now its own layer during a tab switch: the old picture is hidden and the live bar is shown, so only the pill moves |
| `forward-mid-100ms--mobile-light.png` | Walk to Settings (a lazy screen, first visit), 100 ms in: Settings sliding in from the right with all its content, Walk fading out under it | Before `lazyScreen` and `prepareRoute`, this frame could hold the empty Suspense fallback |
| `back-mid-100ms--mobile-light.png` | The on-screen Back from Settings, 100 ms in: Walk coming in from the left | — |
| `loops-forward-mid-120ms-{light,dark}--mobile-light.png` | Walk to the loops screen, 120 ms in: the sheet and cards are in, and the map canvas is still blank (it draws live inside the transition, as it does without one) | — |
| `loops-forward-mid-120ms-light-{130,200}pct--mobile-light.png` | The same at 130% and 200% text | — |
| `loops-back-mid-120ms-{light,dark}--mobile-light.png` | Back from the loops screen: Walk coming in from the left over the faded map, with no wrong or black map snapshot | The first capture went Back from *walking*, which leaves a draft walk. `RecoveryGate` then sent the app straight on to "Resume or save" (a second transition), so the frame did not show what it was named for. It now goes Back from the loops screen |
| `walking-rise-mid-120ms-{light,dark}--mobile-light.png` | Start walk, 120 ms in: the walking screen rising from the bottom, its map already drawing | — |
| `screens-quarter-speed.gif` | Walks, Stats, Walk (crossfades and the pill), Settings and Back, the loops screen and Back. Each transition is stepped 25 ms a frame and played at 10 fps (2.5× slower than real), 320 px, 1.5 MB | — |
| `bundle-before.txt`, `bundle-after.txt` | First-load JS by chunk at `61a7576` and on this branch | — |

The frames come from `EVIDENCE_TASK=M1 GIF_FRAMES=<dir> pnpm test:e2e e2e/screens.spec.ts`. Its
third test runs in evidence runs only. Frames are held with the spec's `holdTransitions`, which
pauses a transition's animations the moment `vt.ready` resolves. The places are London (Clapham
Common, the fake loops).

## Numbers

- First-load JS: **145.6 KB gzip before, 146.9 KB after (+1.3 KB)**. That is the router and
  helper code: the history listener, kinds, the lazy-screen helper, the tap pass-through and the
  pill placement. The motion itself is CSS, and Motion stays out of the shell. App CSS grows by
  the transition rules (under 1 KB).

## Tests

- Unit:
  - `navTransition.test.ts`: every kind, history direction, hints.
  - `TransitionRouter.test.tsx`: a fake `startViewTransition`; the update renders inside it; the
    attribute stays until the transition finishes; the chunk is prepared first, with no fallback
    frame; Back plays as back; a query change and a browser without the API don't transition.
  - `lazyScreen`: preloaded screens render without suspending; a failed load retries.
- e2e `screens.spec.ts`, 2 tests on `mobile-light`, about 2 s each:
  - kinds, durations and mid-frame positions (tab, forward, back, the browser's Back, walking);
  - the pill mid-glide, then at rest;
  - focus on the new h1;
  - the lazy Settings heading present in the held frame;
  - a tap mid-transition reaching the gear;
  - a transition settling on a paused fake clock;
  - reduced motion (150 ms, no movement, the pill doesn't animate).
- e2e `shell.spec.ts`: the pill colour check moved from the item to the gliding shape (same
  colour, radius, and on the active item's box); close-ups wait for the glide to settle.
  `evidence.ts` waits for `<html data-nav>` to go before a full-page shot.
- Run with `--workers=3`: shell, j1-find-loop, j2-walking, onboarding, t37-loop-link, j4-settings,
  j4-stats, j4-walks, pages, stale-chunk, screens, motion, dev-ui, share, j3-summary: **158 passed,
  41 skipped (project filters)**.
- `CI=1`, screens + shell, `--repeat-each=3`, 2 workers, on a machine at load 24 to 28 on 18
  cores (other builders): 57/57.
- Gate: `pnpm lint && pnpm format:check && pnpm typecheck && pnpm test`: passes.

Not checked here: the A15 and the Android WebView (no device in this phase). Android back goes
through the same router listener as the browser's Back.
