# Performance (SPEC §13, Task 26)

Budgets from SPEC §13, reference phone Samsung Galaxy A15 on 4G:

| Budget                                 | Target        | Status                                                                                                                                     |
| -------------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| App shell JS (first load)              | ≤ 150 KB gzip | **149.1 KB** after the Unlock (2026-11-01, `3ff56fe`; 0.9 KB of headroom); checked in CI. Re-run `pnpm --filter @offlead/web check:bundle` |
| Cold start to an interactive goal      | < 2.5 s       | Proxy 1.3 s; A15 not yet timed                                                                                                             |
| Loops shown                            | < 10 s p90    | A15 not yet timed                                                                                                                          |
| Map pans                               | ≥ 50 fps      | A15 not yet timed                                                                                                                          |
| 40-minute recording                    | ≤ 8% battery  | A15 not yet timed                                                                                                                          |
| Recorded distance against a known loop | within ±5%    | A15 not yet timed                                                                                                                          |

## 1. First-load JS: before and after

Measured on the production build (`VITE_API_BASE=https://example.workers.dev pnpm --filter @offlead/web build`),
gzip level 6 (the level Vite reports), counting every JS file `index.html` loads
(its module script, the `modulepreload` links, and everything those import
statically). Walk (`/`) is the first screen, so this is what Walk loads.

| Build                        | First-load JS, gzip | Files |
| ---------------------------- | ------------------- | ----- |
| Before (commit `01c4b93`)    | **304.0 KB**        | 2     |
| After T26                    | **136.0 KB**        | 15    |
| After T25 (Teemo merged)     | **189.3 KB**        | 21    |
| After the Teemo split        | **141.3 KB**        | 19    |
| After the Unlock (`3ff56fe`) | **149.1 KB**        | 21    |
| Budget                       | 150 KB              |       |

T25 put Motion back in the first load (43.5 KB gzip), because Teemo's
`motion.g` and `useAnimate` sat in the Walk screen's eager import graph. The
split is described in section 1b; the T26 breakdown below is still the
description of the other 136 KB.

The first-load CSS is one 9.1 KB gzip file (`app-*.css`). The map's 71 KB CSS
(10.3 KB gzip) belongs to the lazy map chunk.

### What the 304 KB was

Attributed through a source-map build (share of the entry chunk, gzip):

| Part                                                                  | KB gzip  | Where it is now                                                          |
| --------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------ |
| react-dom                                                             | 64.6     | first load (needed)                                                      |
| motion (motion-dom, framer)                                           | 44.6     | lazy: the animating screens load it; the shell keeps only `MotionConfig` |
| Dexie                                                                 | 30.5     | lazy chunk `schema`, fetched by `initSettings` after paint               |
| zod                                                                   | 26.9     | lazy chunk `api`, with the telemetry emitter                             |
| react-aria                                                            | 29.4     | first load: Button, Chip and Segmented on the goal screen                |
| react-router, Phosphor, other                                         | rest     | first load                                                               |
| Screens (loops, walking, summary, stats, walks, settings, legal text) | about 25 | one lazy chunk each                                                      |

### What changed

- **Lazy routes** in `app/routes.tsx` for walks, stats, settings, loops,
  walking, summary, walk detail, privacy and terms. Paths are unchanged. Walk
  stays eager. A lazy tab waits inside `TabsLayout`, so the tab bar does not
  flash; every other lazy screen waits in a `Suspense` layout route.
  `RouteFocus` already waited for a late `h1`, so focus handling is unchanged.
  The two legal route paths moved to `features/settings/paths.ts` so
  `routes.tsx` need not import `SettingsScreen` to read them.
- **Idle warm-up** (`preloadScreens`, called from `main.tsx`): when the browser
  is idle after the first screen, the loops, walks and stats chunks are fetched,
  so tapping through still feels instant. It is not in the first load. It is
  skipped where `requestIdleCallback` is missing.
- **zod and the telemetry emitter are a lazy chunk.** zod (27 KB gzip) came in
  through three places in the shell: the API client's error body, the postcode
  lookup's response schema, and the telemetry emitter's event gate. The first
  two `import('@offlead/core/api')` on use (new `./api` export in
  `packages/core`); a failed chunk fetch there behaves like a failed network
  call. `lib/telemetry/index.ts` keeps its fire-and-forget API but loads the
  emitter on the first call; the on/off choice is read when the event reaches
  the emitter, and "Delete all data" clears after events still on their way
  (both pinned in `optout.test.ts`).
- Already lazy before this task, and kept lazy by the budget check: MapLibre and
  its CSS (`WalkMap`), PMTiles, the share renderer and composer, confetti, the
  Capacitor plugins. (Sentry was also lazy; it is removed, decision 67.)

### 1b. Teemo: static pose first, Motion lazy

Teemo (`ui/teemo/`) is two layers:

- **Static pose** (`Teemo.tsx`, `TeemoSvg.tsx`, `art.ts`, `motionFor.ts`; about
  5 KB gzip in the first load). Plain SVG, rendered at once. For a pose whose
  animation starts away from the drawing (`oops` starts with the head tilted
  8 degrees), the static render draws that first frame (`FIRST_FRAME`), so the
  swap does not jump. `motionFor.ts` has only type imports from Motion.
- **Animated layer** (`TeemoAnimated.tsx`, with `motion/react`; about 45 KB
  gzip, three lazy chunks). `Teemo` fetches it with a dynamic `import()` from a
  `requestIdleCallback` (timeout 1.5 s; a 100 ms timer where that is missing),
  then swaps it in. It draws the same markup with `motion.g` where the static
  one has `g`, so there is no layout shift (the `svg` is the same size either
  way; a test compares the path data of both). Once loaded, later Teemos in the
  session start animated straight away.
- **Reduced motion never loads it.** `Teemo` reads
  `(prefers-reduced-motion: reduce)` itself (what `MotionConfig
reducedMotion="user"` in `main.tsx` follows). The animated layer still obeys
  a `MotionConfig` of `"always"`.
- A failed chunk fetch (offline, stale deploy) leaves the still pose, which is
  a complete Teemo.

`main.tsx` keeps `<MotionConfig>`; the bundle test now also fails if Motion's
engine (`data-framer-appear-id`) is in a first-load chunk. Other Motion users
(`Sheet`, `Confetti`, `useCountUp`, `OffRouteNudge`, the map) are in lazy chunks.

First load after the split: 141.3 KB gzip, 19 files; the 5 KB over T26 is
Teemo's static layer (the art data and the SVG renderer) and the idle loader.

### What was in the first load after T26 (86 KB entry plus 14 shared chunks)

| KB gzip | File                                                                             |
| ------- | -------------------------------------------------------------------------------- |
| 86.0    | `app` (react-dom 62, Phosphor 5.6, the goal screen, settings mirror, API client) |
| 16.7    | `Button` (react-aria-components Button)                                          |
| 10.0    | `Screen` (react-router)                                                          |
| 4.9     | `Segmented`                                                                      |
| 4.6     | `FocusScope`                                                                     |
| 3.6     | `components` (react-router)                                                      |
| 3.2     | `dist` (Capacitor core)                                                          |
| 3.0     | `react`                                                                          |
| 3.9     | the rest (nine files of 1.7 KB and under)                                        |

After T26 there was about 14 KB of headroom; with Teemo's static layer there is about 9 KB. The next candidates, if the budget is ever
tight again: replace react-aria's `Button`, `ToggleButton` and `RadioGroup` on
the goal screen with plain elements (an estimated 20 to 25 KB, not measured, and it gives up
their accessibility handling, so run the a11y suite first). Lazy-loading the
Capacitor core (3 KB) only helped the hosted web build, which is retired
(decision 74); the Android app needs it at start.

### Largest lazy chunks (fetched on demand)

| KB gzip | Chunk                         | Fetched when                           |
| ------- | ----------------------------- | -------------------------------------- |
| 290.9   | `WalkMap` (MapLibre, PMTiles) | the first map (loops, walking, detail) |
| 147.5   | `maplibre-gl-worker`          | with the first map                     |
| 24.7    | `react` (motion)              | idle after the first paint (Teemo)     |
| 20.3    | `use-reduced-motion` (motion) | with the `react` chunk above           |
| 31.2    | `schema` (Dexie)              | right after the first paint            |
| 25.6    | `api` (zod)                   | after the first paint                  |
| 24.3    | `LoopOptions`                 | warmed when idle                       |
| 21.3    | `WalkingScreen`               | when a walk starts                     |

The map is about 440 KB gzip with its worker. It is the biggest part of
"loops shown < 10 s" on a cold 4G start, so time it on the A15 before
deciding whether to warm it when idle too (it costs data and CPU for someone
who never opens a map).

## 2. The budget check

`apps/web/src/perf/bundleBudget.test.ts` runs inside `pnpm test` (so in the
existing CI test job; no workflow file was edited). It builds the app once into
a temp folder (about a second with Vite 8), reads `index.html`, follows the
static imports, and fails when:

- the first-load JS is over 150 KB gzip (the message lists the biggest files);
- MapLibre, Dexie, zod, Motion or the share renderer appears in a first-load
  chunk. Each is found by a string only that library leaves in a minified
  chunk, and the test also checks that some lazy chunk still holds the string,
  so a library update that changes the string fails loudly instead of passing
  an empty search.

`pnpm --filter @offlead/web check:bundle` runs only that file and prints the
per-chunk table (`BUNDLE_REPORT=1`). The budget is counted in 1000-byte KB, as
Vite reports it, which is a little stricter than 1024.

Checked by hand: with the budget set to 100 KB the test fails with the
message above.

## 3. Cold-start proxy (laptop, not the A15)

`apps/web/scripts/perf-shell.mjs` loads the built app in mobile Chromium
(Pixel-sized viewport, 1.75 DPR, touch) with the throttling Lighthouse's mobile
preset uses: 4x CPU slowdown, Slow 4G (150 ms RTT, 1.6 Mbps down, 750 kbps up),
a cold cache. Five runs, median. It serves `dist` (the web build that goes
into the Android app) itself with gzip, as Cloudflare Pages did for the
retired web app, because `vite preview` sends everything uncompressed and
the throttled download would then be about three times too slow.

Environment: Apple silicon Mac, Playwright 1.64.1 Chromium, `dist` built from
this branch (after) and from `01c4b93` (before). The "goal controls" time is
when the first button inside `<main>` (the goal chips) exists.

| Metric (median of 5)                | Before  | After        |
| ----------------------------------- | ------- | ------------ |
| First contentful paint              | 2088 ms | 1264-1328 ms |
| Largest contentful paint            | 2088 ms | 1264-1328 ms |
| Goal controls on screen             | 2068 ms | 1249-1309 ms |
| Total blocking time (after FCP)     | 0 ms    | 0 ms         |
| Cumulative layout shift             | 0.0002  | 0.0002       |
| JS fetched before the goal controls | 304 KB  | 136 KB       |
| JS fetched in the first 6 s         | 305 KB  | 297 KB       |

The "after" range is two separate five-run sets (1328 ms and 1264 ms).

Read this as a proxy: the A15's CPU is slower than a 4x-throttled M-series
core, and its WebView is not Chromium on a Mac. The idle warm-up fetches about
160 KB more after the first screen (loops, tabs, Dexie, the emitter), so total
bytes in the first 6 s are about the same as before; what moved is how much is
on the way to the first screen.

**Lighthouse itself was not run.** It is not installed in the repo or on the
machine, and the task allows no new dependency, so installing it (an `npx`
download) was left for you to approve. To get the official score on the same
build:

```sh
VITE_API_BASE=https://example.workers.dev pnpm --filter @offlead/web build
PORT=5176 pnpm --filter @offlead/web preview &     # then stop it by its port
npx lighthouse http://localhost:5176/ --preset=perf --form-factor=mobile \
  --only-categories=performance --output=json --output-path=./lh.json
```

Note that `vite preview` does not compress, so the simulated-throttling
numbers will read worse than production. The app is no longer on Pages (the
hosted web app is retired, decision 74; `offlead.uk` is the brand site), so a
local build like this is the only Lighthouse target; the numbers that count
are the A15's (section 4).

## 4. A15 measurements (to do at final testing)

Not measured yet. On the founder's A15, release build, 4G (or the throttled
profile), after the Play-style install, Chrome DevTools or `adb` as noted.
Record the date, build and result in the table below.

- [ ] **Cold start to an interactive goal screen, < 2.5 s.** Kill the app,
      `adb shell am start -W` for the launch time, then the time until the goal
      chips take a tap (CDP: first `main button` present). Ten cold starts,
      median and worst.
- [ ] **Loops shown, p90 < 10 s.** From tapping a goal and a start point to the
      first loop card, 20 requests over a mix of cached and uncached areas, on
      4G. p50, p90, p99. The app records this itself as the `loops_shown`
      counter's latency bucket.
- [ ] **Map pans at ≥ 50 fps.** Drag the map for 10 s on the loops screen and
      on the walking screen (`adb shell dumpsys gfxinfo` janky-frame share, or
      DevTools Performance).
- [ ] **40-minute recording, ≤ 8% battery.** Screen off, GPS recording, started
      at a known charge (`adb shell dumpsys batterystats --reset`, then
      `--charged`), Doze as in real use.
- [ ] **Recorded distance within ±5% of the loop**, on a loop of known length.
- [ ] **Shell on the device:** confirm the Capacitor build's first load matches
      the web's 149 KB (assets are local, so only parse and execute time
      count), and time `Walk` visible on the phone.
- [ ] Re-run `pnpm check:bundle` on the release build commit.

| Date | Build | Cold start | Loops p50 / p90 | Pan fps | Battery, 40 min | Distance error |
| ---- | ----- | ---------- | --------------- | ------- | --------------- | -------------- |
|      |       |            |                 |         |                 |                |

## Brand site: the living map (decision 81, budgets from V2)

The X2 three.js site below is being replaced by the living-map site (DESIGN §10). Its budgets,
checked in V6 with the same Lighthouse set-up as below:

| Budget                                        | Target        | Now                                                                      |
| --------------------------------------------- | ------------- | ------------------------------------------------------------------------ |
| HTML + CSS + first JS before the map          | at most 60 KB | not built yet (V3)                                                       |
| The map module, shader, mask and loops (lazy) | about 50 KB   | not built yet (V4). The V1 mock-up's mask alone is 468 KB: downsample it |
| The poster (LCP image), per theme             | at most 60 KB | not built yet (V4)                                                       |
| LCP                                           | at most 2.5 s | —                                                                        |
| CLS                                           | under 0.05    | —                                                                        |
| Lighthouse mobile performance / a11y          | 90+ / 100     | —                                                                        |

Rules that keep them: the poster paints first and the map module loads after first paint; the
canvas's pixel ratio is capped at 1.5; rendering stops off screen and in a hidden tab; reduced
motion, save-data and no WebGL keep the poster. three.js leaves the site (it was 144 KB of the
220 KB lazy budget).

## Brand site (2026-11-01, X2: the 3D hero on; being replaced, above)

Lighthouse 13 mobile (its default throttling: 4x CPU, slow 4G), run three times against the built
`dist-site` served locally, with Playwright's Chromium (`CHROME_PATH` pointing at it,
`--headless=new --no-sandbox`); the 3D scene loaded in these runs:

| Run | Performance | Accessibility | Best practices | SEO | FCP   | LCP   | CLS | TBT    |
| --- | ----------- | ------------- | -------------- | --- | ----- | ----- | --- | ------ |
| 1   | 97          | 100           | 100            | 100 | 0.8 s | 0.8 s | 0   | 190 ms |
| 2   | 99          | 100           | 100            | 100 | 0.8 s | 0.8 s | 0   | 50 ms  |
| 3   | 100         | 100           | 100            | 100 | 0.8 s | 0.8 s | 0   | 10 ms  |

It is a local server, so network time is a floor; run `npx lighthouse https://offlead.uk/
--form-factor=mobile` from a normal terminal for a field check. Budgets (DESIGN section 10):

| Budget                               | Target         | Now                                                                         |
| ------------------------------------ | -------------- | --------------------------------------------------------------------------- |
| HTML + CSS + first JS before any 3D  | at most 60 KB  | **14.5 KB gzip** (HTML 7.8, CSS 3.7, JS 3.0), plus the hero image and fonts |
| three.js and the scene (lazy chunk)  | at most 220 KB | **144 KB gzip** (`scene-*.js`); it loads after the page has painted         |
| LCP                                  | at most 2.5 s  | 0.8 s (simulated mobile)                                                    |
| CLS                                  | under 0.05     | 0 (and the fallback from 3D to the static page moves nothing: e2e)          |
| Lighthouse mobile performance / a11y | 90+ / 100      | 97 to 100 / 100                                                             |

What kept those numbers (found in the X2 pass):

- The brand CSS pointed at its fonts with a path that resolved to `/assets/assets/fonts/...`, so
  the live site never loaded Nunito or Figtree (it got the HTML fallback and used system fonts).
  They are now bundled and preloaded, with `font-display: optional` so a slow font never shifts
  the layout.
- The 3D layout (words on panels) is decided when the script runs, not when three.js has loaded,
  and the hero layout is the same with or without 3D; so a weak device that drops to the static
  page after the first frames moves nothing (the first Lighthouse run of this pass scored a CLS of
  0.43 before this).
- three.js is imported once the page has loaded and the browser is idle, never before the first
  paint; the beat screenshots below the hero are `loading="lazy"`.

Weak-device rules (`capability.ts`): reduced motion, save-data, no WebGL, two or fewer cores, 2 GB
or less memory, or a software renderer (SwiftShader, llvmpipe) show the static page; and on any
device the first 30 frames are timed: a median frame gap over 24 ms drops the scene. A test may set
`window.__offleadForce3d` to run the scene on a software renderer (it skips only the weak-device
checks, never reduced motion, save-data or WebGL).
