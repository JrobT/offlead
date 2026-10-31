# E1: the e2e suite back under CI's 30 minutes after the motion pass

CI run [41136838597](https://github.com/JrobT/offlead/actions/runs/41136838597) (`fc97dd7`, the
motion pass, S1 and A1) was cancelled at 30 min: 279 passed, 1 failed (`loops-arrival`), with 56.0
min of summed test time over 2 workers. The last green run,
[41102589268](https://github.com/JrobT/offlead/actions/runs/41102589268), summed 33.1 min (tests
17.1 min wall, job 19 min 27 s).

## What changed

| Change | Files | Why it keeps what the suite proves |
| --- | --- | --- |
| **Fast motion for e2e.** Every test starts with `localStorage['offlead-e2e-motion'] = 'fast'` (`storageState`, as `offlead.introSeen` already was). At boot the app then cuts between screens instead of a View Transition, ends every CSS animation and transition and every Web Animation it starts at once, sets the spring tokens JS reads to 1 ms, sets `MotionGlobalConfig.skipAnimations` (sheet snaps, the card's draw-in, Teemo), and gives the map's own motion (route draw, flights, follow camera, bin line, pin and symbol fades) 1 ms via `mapMs`. | `src/app/e2eMotion.ts`, `src/app/e2eMotionFlag.ts`, `src/main.tsx`, `src/app/TransitionRouter.tsx`, `src/lib/map/{motion,routeLayer,helpers,pinsLayer,WalkMap}.ts(x)`, `src/features/walking/useFollowCamera.ts`, `e2e/storage.ts`, `playwright.config.ts` | End states are the same and the same code runs (the route still goes `drawing` then `drawn`, Presence still goes `entering` then `settled`), only over 0-1 ms. Installed only under `import.meta.env.DEV` and only with the flag: a production build has none of it but one unused attribute-name constant (first-load JS 143.86 to 143.89 KB gzip, index.html's scripts and modulepreloads; the budget test passes). Unit test: `src/app/e2eMotion.test.ts`. |
| **Specs about motion use real motion** (`test.use({ storageState: realMotion })`). | `motion`, `screens`, `m23-dialogs-notices`, `m789-motion`, `loops-arrival`, `dev-ui` (whole files); j3-summary's draw-in; map's draw and fly; j1's fly and draw; bin's note frames and line draw; the whole `mobile-reduced-motion` project; the manual `a11y-audit` driver | Unchanged tests, unchanged motion. The full list is in DESIGN.md §5 "Fast motion, for e2e". Beyond the specs written about motion, running the whole suite in fast motion found the rest: exactly 7 tests failed (dev-ui's two transition-token checks, bin's note frames and line draw, j1's fly, map's draw and fly), and nothing else. |
| **Project `testMatch` anchored** (`specs(...)` builds `(^\|/)(names)\.spec\.ts$`). `motion` no longer matches `m789-motion` in the dark project (it ran 7 motion tests there with no colour check). The reduced-motion project lists `m789-motion` by name, since its reduced test relied on the same accident. | `playwright.config.ts` | m789's reduced-motion test still runs in that project. `--list` before and after differs only by these: mobile-dark loses m789-motion (8) and motion (9). |
| **Dark repeats only what colour changes.** `motion.spec` runs in dark only for evidence runs (M0 added it for the dark pictures; no test in it checks colour). Four goal tests with no axe or colour check skip dark unless `EVIDENCE_TASK` is set, like j3-summary's `lightOnly`. | `playwright.config.ts`, `e2e/goal.spec.ts` | The light project runs them; evidence runs still take both themes. Dark tests run: 36 to 20. |
| **`loops-arrival`'s dropped place on the page clock.** It sampled the place's overshoot (about 80 ms of a 300 ms spring) on the map's frames and failed on CI, locally at 2 workers and under load. It now holds the page clock and plays the drop 16 ms at a time. | `e2e/loops-arrival.spec.ts` | Same assertions (falls 12 px, overshoots past 0.2 px, lands at 0). Stretching the curve to 1.5 s was tried first and still failed under 80 busy loops (frames 500 ms apart). |
| **Time waits for theme transitions** replaced by `settled()` (places x2, j4-settings x2, shell, gpx). | those specs | Wait on state, not time (lessons CI-E2E, T12). |

The specs that do not test motion keep every assertion. Two axe tests that failed on main's tip
locally (`j4-stats` at 200% and `places`' dialog: axe read colours through a fade still in
progress) now pass, since the fade has ended when axe runs.

## Measurements

All local runs are on this M-series Mac (18 cores), `CI=1` (2 workers, 60 s timeout, recording on
failure only), the same Chromium (SwiftShader WebGL) as CI, against three worktrees: **pre**
(`3f5fcc7`, the last green CI run before the motion pass), **base** (`fc97dd7`, main's tip) and
**E1** (this branch). Summed test time is the sum of every test's duration from the list reporter.
CPU is user + sys of Playwright, Chromium and Vite. Load is `yes` busy loops (stopped by PID); 80
loops is the CI-E2E rig and the only one that reproduced CI's own failure (`loops-arrival`).

### Summed test time per project (min / tests run)

| Run | mobile-light | mobile-dark | reduced | desktop | **Total** | Wall | CPU s | Failed |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CI 41102589268 (pre) | 28.9 / 199 | 2.4 / 25 | 0.4 / 5 | 1.4 / 10 | **33.1** / 239 | 17.1 min | | 0 |
| CI 41136838597 (base) | 47.7 / 227 | 5.2 / 36 | 0.9 / 7 | 2.2 / 10 | **56.0** / 280 | 29.1 min | | 1 |
| Local, 80 loops, pre | 15.8 / 199 | 0.7 / 25 | 0.2 / 5 | 1.3 / 10 | **18.0** / 239 | 578 s | 859 | 1 (loop-options 200%) |
| Local, 80 loops, base | 17.6 / 227 | 1.3 / 36 | 0.3 / 7 | 1.3 / 10 | **20.4** / 280 | 649 s | 1037 | 1 (loops-arrival, as CI) |
| Local, 80 loops, **E1** | 16.1 / 227 | 0.6 / 20 | 0.2 / 7 | 1.2 / 10 | **18.1** / 264 | 583 s | 938 | **0** |
| Local, no load, pre | 8.1 / 199 | 0.6 / 25 | 0.1 / 5 | 0.5 / 10 | **9.2** / 239 | 287 s | 1523 | 0 |
| Local, no load, base | 9.6 / 227 | 1.0 / 36 | 0.2 / 7 | 0.6 / 10 | **11.4** / 280 | 356 s | 1705 | 3 |
| Local, no load, **E1** | 7.6 / 227 | 0.4 / 20 | 0.2 / 7 | 0.3 / 10 | **8.5** / 264 | 266 s | 1047 | **0** |
| Local, default config (4 workers, recording), **E1** | 8.7 / 227 | 0.5 / 20 | 0.2 / 7 | 0.3 / 10 | 9.7 / 264 | 163 s | 1170 | **0** |

Intermediate runs (32 loops: pre 11.1, base 13.6, E1 before the map's motion and the dark trims
11.5 min) are in the same direction.

### Heaviest specs (summed s; local 80 loops and no load, CI for scale)

| Spec (mobile-light) | 80 loops pre | base | **E1** | no load base | **E1** | CI pre | CI base |
| --- | --- | --- | --- | --- | --- | --- | --- |
| j2-walking | 94.3 | 103.6 | **87.4** | 34.9 | **33.1** | 176.1 | 256.1 |
| j1-find-loop | 106.8 | 109.4 | **94.4** | 53.4 | **39.4** | 154.1 | 211.1 |
| bin | 71.9 | 109.1 | **102.2** | 32.3 | **30.0** | 106.1 | 203.0 |
| places | 59.5 | 63.1 | **63.4** | 35.2 | **30.8** | 127.2 | 191.4 |
| t37-loop-link | 61.6 | 60.8 | **48.9** | 50.2 | **26.0** | 125.9 | 186.5 |
| shell | 39.4 | 47.7 | **40.2** | 46.5 | **31.5** | 109.6 | 178.1 |
| map | 89.2 | 79.6 | **77.8** | 27.3 | **20.6** | 102.1 | 156.0 |
| d67-walking | 68.3 | 53.4 | **51.2** | 21.7 | **18.3** | 111.6 | 151.0 |
| loop-options | 87.7 | 67.2 | **66.9** | 22.6 | **10.7** | 82.5 | 112.4 |
| j3-summary | 18.0 | 29.3 | **19.8** | 26.4 | **14.5** | 49.9 | 92.3 |

Where the CPU went (one loop-options run, CPU per Chromium process type): GPU process 128 s,
renderer 6.9 s, browser 2.7 s before; 29 s, 5.8 s, 2.2 s after the map's motion took 1 ms. Opening
one loops screen: 9.1 CPU-s of GPU process before, 3.1 after.

### Estimate for CI

Two things moved CI from 33.1 to 56.0 min. **The runner:** specs nothing touched were 1.5x slower
in the cancelled run (smoke 3.0 to 5.6 s, record-spike 3.4 to 5.2 s, stale-chunk 6.2 to 9.7 s).
**The motion pass and S1/A1:** locally, at the same load, +13% summed (80 loops: 18.0 to 20.4).

Scaling CI's own numbers by the local ratios:

| Runner | Proxy | Estimate, summed | Wall (÷2 workers) + 2.4 min setup |
| --- | --- | --- | --- |
| like the green run | 80 loops, E1 / pre = 1.006 | 33.3 min | about 19.5 min job |
| like the green run | no-load CPU, E1 / pre = 0.69 | 22.8 min | about 14 min job |
| like the cancelled run | 80 loops, E1 / base = 0.887 | 49.7 min | about 28 min job |
| like the cancelled run | no-load CPU, E1 / base = 0.61 | 34.4 min | about 20 min job |

The 80-loop rig is the conservative one: it reproduced CI's failure, and it is the only one where
SwiftShader cannot spread a frame over idle cores. On a runner like the green one E1 meets the
≤ 34 min target (33.3 conservatively). On a runner as slow as the cancelled one the conservative
estimate is about 28 min of a 30 min job: under, but not by the margin the plan asks for. See
"Open" for what would give that margin.

## Open

- **The floor per test on CI is the page load, not motion.** Every navigation fetches about 240
  modules from the Vite dev server (measured: `/` 238 requests, `/settings` 252), and the
  cheapest specs cost 3 to 5.6 s per test on CI (smoke, record-spike). Fast motion cannot touch
  that. What would: serving the e2e from a bundled build (CI-E2E measured 25% less CPU, but
  `share-render` and `shell` need the dev server, so it means two web servers), or Vite's bundled
  dev mode; or fewer page loads per test (the 130% / 200% pairs open the screen twice, but most
  set the text size before the screen opens, so merging them changes what they test). Owner's
  call; not done here.
- `bin.spec` grew by about 30 s at 80 loops with M8's line tests (real motion, clock-stepped map
  frames); they test motion and stay.
- The 80-loop pre-motion run failed `loop-options` at 200% once (not seen on E1).
- Nothing pushed; the next CI run is the real check.

## Files

| File | What it shows |
| --- | --- |
| `README.md` | This page: changes, measurements, estimate. |
| `lessons.md` | What went wrong or surprised, for the shared lessons. |

The run logs are not kept in git (several MB); the numbers above are taken from them by the summing
script described in "Measurements".
