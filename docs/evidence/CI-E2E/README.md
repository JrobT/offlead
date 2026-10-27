# CI-E2E: a stable Playwright suite on GitHub's runner

Result: run [40563992788](https://github.com/JrobT/offlead/actions/runs/40563992788) (PR #1, draft): **271 passed, 33 skipped, 0 failed, 0 retries**. The e2e job took 16 min 58 s (tests 15.9 min). It is green, but over the 15 min target; see "Still slow" below. One run only, by the founder's instruction.

Before: run 40554099855 (sha 38b94ec): 21 failed, 250 passed, 33 skipped; 17.2 min of tests, 19 min 19 s for the job.

The test count is unchanged: `playwright test --list` shows 304 before and after. No test was deleted, skipped or tagged.

## Causes found (from the CI traces, then reproduced locally)

1. **The suite is CPU-bound and the runner is small.** The repo is private, so `ubuntu-latest` has 2 vCPUs. Run locally, the whole suite uses about 970 CPU-seconds (user + sys), about 85% of it in map tests. Every map page load costs about 7 CPU-seconds, nearly all of it in Chromium's GPU process: WebGL is software-rendered (SwiftShader) on the M5 Max too, so "no GPU" is not the difference, the core count is. 4 workers on 2 cores made each test 5-10x slower than on a laptop.
2. **The 30 s test timeout had no headroom.** In the failed run the simplest map test (credit line, which only loads the map) took 21-24 s. Every one of the 21 failures is a test that has a few more steps: 29-39 s for the draw, walking, theme-toggle, fly and focus-ring tests, and four page loads plus axe in the "forced opposite theme" test. The `page.evaluate` / `locator.click` "timed out" and "page closed" errors are the test timeout firing mid-call (trace of the theme-toggle test: `page.goto` 6.2 s, `data-map-loaded` 12.8 s, then the first snapshot ran out of time). `data-theme-resolved` `""` is the same thing: the page was torn down.
3. **Wall-clock assertions.** The draw and fly are timed by the page's clock and animation frames, but the tests looked at them through Playwright round trips and `waitForTimeout`:
   - draw: `replayDraw()` returned, then the 1.3 s draw was over before `expect(... 'drawing')` ran (`Received: "drawn"`), or before the 0.4 s snapshot (`late` pixel already route-coloured);
   - fly: measured 3,510 / 1,351 / 1,970 ms against `< 1200`, and 981 ms against `< 400` for the instant jump, because a slow frame delays `moveend` and the 100 ms `setTimeout` in the measurement.
   The same failures reproduce locally under CPU load with the old tests (see below).
4. **Not causes.** Video, trace and screenshots: turning them off saved 3% of CPU. The Vite dev server: `page.goto` takes 3-6 s on the runner (about 300 unbundled modules, each served late under load), but the 25% CPU saved by serving a production build did not remove any failure, and some tests need the dev server (see "Proposals"). The two `[vite] connecting` lines per map load are MapLibre's worker, not a page reload.

## Fixes

| File | Change | Why it is not a weaker check |
| --- | --- | --- |
| `e2e/map.spec.ts` draw test | Page clock via `page.clock.install()` before load, paused once the map is up (`pauseClock`), moved with `fastForward`. `drawing` is asserted while the clock is paused (so it cannot have ended), the start is drawn and the end is not at +400 ms, still `drawing` 20 ms short of `routeDrawDuration(length)`, `drawn` 20 ms after. The duration must also be inside DESIGN.md's 1.2-2.0 s. | Tighter than the old "900-2600 ms wall clock". Reduced motion: no `drawing` state is ever observed (MutationObserver), route complete at once. |
| `e2e/map.spec.ts` fly test | Same clock. `movestart` only at +595 ms, `moveend` at +620 ms. Reduced motion: both events with zero time passed. Camera ends at Clapham Common. | Old: 650-1200 ms (and < 400 ms for the jump) on a wall clock. Mutation check: with `FLY_DURATION_MS = 900` the test fails. |
| `e2e/map.spec.ts` focus-ring test | Arrow-key pan waits (`waitForFunction`) for the camera to move and settle instead of `waitForTimeout(600)`; Shift+Arrow waits for idle, then the bearing must be unchanged. | Same assertions. |
| `e2e/map-support.ts` `waitForIdle` | Checks `loaded() && areTilesLoaded() && !isMoving()` at the end of a frame rendered after the call. The `waitForTimeout(150)` calls before it (walking, theme toggle) are gone. | A just-changed source reports `loaded() === false` straight away, so no pause is needed. |
| `e2e/map-support.ts` `hexToRgb` | Accepts `#fff`. | Only matters if the app is served minified (see Proposals). |
| `playwright.config.ts` (`CI` only) | `workers: 2`; test timeout 60 s, `expect` timeout 15 s; `video`/`trace` `retain-on-failure`, `screenshot` `only-on-failure`. Local settings are unchanged (4 workers, 30 s, everything recorded, which the evidence runs need). | Settings, not assertions. **No retries are used.** |

## Evidence

Reproduction rig (local, M5 Max): 40 or 80 busy loops (`yes`) while the suite runs, to slow it down like the runner. With 40 loops and the **old** map spec: draw `late` pixel already drawn (3 projects), fly 1,259 and 1,277 ms vs `< 1200`, draw 2,780 ms vs `< 2600`: the same kinds of failure as CI. With 80 loops and the **new** specs, 2 workers, CI settings: the whole suite, 271 passed, 33 skipped, 5.7 min (against 2.4 min unloaded), no failures.

| Run | Server / config | Result | Time |
| --- | --- | --- | --- |
| Local, no load, old config | dev, 4 workers, everything recorded | 271 passed, 973 CPU-s | 2.4 min |
| Local, old config, artifacts off | dev, 4 workers | 271 passed, 947 CPU-s | 2.3 min |
| Local, production build served by `vite preview` | 4 workers | 232 passed, 39 failed (dev-server-only tests, `#fff`) , 724 CPU-s | 2.1 min |
| Local, 80 busy loops, new code, CI settings | dev, 2 workers | 271 passed, 33 skipped | 5.7 min |
| CI 40554099855 (before) | dev, 4 workers | 21 failed, 250 passed | 17.2 min tests |
| CI 40563992788 (after) | dev, 2 workers, CI settings | 271 passed, 33 skipped | 15.9 min tests, 16 min 58 s job |

## Still slow (15 min target missed) and proposals for the founder

The suite needs roughly 900 CPU-seconds on 2 slow vCPUs; fewer workers cannot shorten that. Options, none of which I touched (`.github/workflows/*` is yours):

1. **Shard the e2e job** (cheapest, no new cost): `strategy: matrix: shard: [1, 2]` and `pnpm --filter @offlead/web exec playwright test --shard=${{ matrix.shard }}/2`. Two runners halve the time (about 8-9 min each). Upload artifacts per shard name.
2. **Or a 4-core runner** for the e2e job (`runs-on: ubuntu-latest-4-cores`, a paid larger runner), then set `workers: 4` for `CI` in the config.
3. **Serve a production build for the specs that can.** `vite build` then `vite preview` cut CPU by 25% locally and `page.goto` from seconds to milliseconds, but `share-render.spec.ts` imports `/src/...` modules through the dev server and `shell.spec.ts` blocks `src/main.tsx`, so those specs need the dev server. This would mean two web servers and per-spec `baseURL`; I did not do it.
4. **Gitleaks fails on pull requests** in this run, unrelated to e2e: the action gets `403 Resource not accessible by integration` listing the PR's commits because the workflow sets `permissions: contents: read` only. Fix: add `pull-requests: read` to the `secrets` job (or the workflow). It passed on `push` to `main` before.

If a test turns flaky on the runner later, the remaining lever is `retries: 1` under `process.env.CI`. I did not need it.
