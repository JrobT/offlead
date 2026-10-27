# T08 · Map component (2026-10-27, updated after review)

`<WalkMap>` lives in `apps/web/src/lib/map/`. It's lazy (its own chunk), uses `maplibre-gl` 6.15.0 from npm, and has a dev page at `src/dev/Map.tsx` (T7's registry serves it at `/dev/map`).

**Screenshots were taken with live OpenFreeMap tiles** (`MAP_LIVE=1 EVIDENCE_TASK=T08`). The normal e2e run stubs the tiles from the London fixture tiles, so it is offline and deterministic. All fixture loops are from London (Clapham Common, Greenwich Park); nothing is from anyone's real walks.

## Review fixes

| # | Request | Done | Where |
| --- | --- | --- | --- |
| 1 | While walking (DESIGN.md §1, revised): remaining loop `route` at 45% and 3 px on the 9 px casing, walked part full `route` at 5 px, position dot (12 px `route`, 2.5 px `route-casing`), `setPosition` | ✅ Merged `main`. `setWalked` switches the line to 3 px / 45%; the walked layer is 5 px; `setPosition(lngLat)` (and a `position` prop) draws the dot. The dev page puts the walker at the end of the walked part. The e2e test measures pixels on a straight line: walked is route colour at 1 px off the centre, the remaining loop is the 45% blend and gone at 2.5 px off the centre (so it is thinner than 3 px), the walked and remaining colours differ by at least 1.5:1, the dot is route colour with a route-casing ring. | `routeLayer.ts`, `map.spec.ts`, `map-walked--*.png` |
| 2 | Draw cost on low-end GPUs | ✅ The gradient is `['interpolate', ['linear'], ['line-progress'], 0, c, p, c, p+1e-4, 'transparent', 1, 'transparent']` (a unit test forbids `step`). Colours are read once per draw (a test counts the reads), and a frame writes two gradients, not four paint properties. Benchmarked at 6× CPU throttling: median draw frame 50–67 ms → 33 ms (see below). | `routeLayer.ts`, `bundle.txt`, `bench-*.json` |
| 3 | False failovers | ✅ The 10 s timer starts on the source's first `dataloading`; it pauses while the page is hidden and restarts on `visibilitychange` (visible) and `online`; `failed` returns to `primary` once a tile arrives (and can fail again); 3 tile errors in a row must span at least 3 s. A failed TileJSON still fails at once. Each case has a unit test. | `basemap.ts`, `failover.test.ts`, `WalkMap.test.tsx` |
| 4 | Dev page URL | ✅ `git mv MapDev.tsx Map.tsx`, comments updated, `main-hook.patch` deleted. **T7's registry is not on `main` yet, so the local `/dev/map` shim in `main.tsx` stays uncommitted** (one line, below); `e2e/map.spec.ts` needs it until the registry lands. | `src/dev/Map.tsx` |
| 5 | Keyboard rotation | ✅ `map.keyboard.disableRotation()`; e2e: ArrowRight pans, Shift+ArrowRight leaves the bearing alone. | `WalkMap.tsx` |
| 6 | Accessibility | ✅ `locale: {'Map.Title': ariaLabel}` names the canvas, and the wrapper's duplicate `role="region"` is gone (e2e: exactly one region, named). Focus ring: `.maplibregl-canvas:focus-visible`, 2 px `accent`, negative offset (e2e checks style, width, offset and colour after tabbing). Error boundary around the lazy map: DESIGN.md "No signal" copy with a "Try again" that makes a fresh `lazy` (tested with a failing chunk). | `walkmap.css`, `index.tsx`, `index.test.tsx` |
| 7 | PMTiles import | ✅ The cached import promise is cleared on failure, and the status becomes `failed` (no style swap). Tested. | `WalkMap.tsx` |
| 8 | Reduced motion | ✅ `useReducedMotionConfig()`: the prop wins, then the app's `MotionConfig` (`always` / `never` / `user`), then the system. `resolveReducedMotion` is unit-tested, and the component is tested under `always` and `never`. | `motion.ts`, `WalkMap.test.tsx` |
| 9 | StrictMode | ✅ `firstRender` is reset in the mount effect's cleanup. A test mounts under `<StrictMode>` with a route and checks one `fitBounds`, no `flyTo`, and that a later route change does fly. | `WalkMap.tsx` |
| 10 | Host allowlist | ✅ `transformRequest` allows OpenFreeMap, the fallback's host (PMTiles or style URL), the page's own origin, `blob:` / `data:`, and the `allowedHosts` prop; anything else is replaced by `data:,` and warned about. Unit tests, a component test, and an e2e test that lists every host the page contacts. | `basemap.ts`, `failover.test.ts`, `map.spec.ts` |
| 11 | Style test | ✅ The checker now also finds colour names (`red`, `transparent`, all 148 CSS names) inside expressions, with a test of the checker itself. The style files are compared with `fork-style.mjs` run on a committed Positron snapshot (`positron.json`; `--fetch` refreshes it). | `style.test.ts`, `scripts/map-styles/` |
| 12 | GIF and water contrast | ✅ The clip waits for the tiles, starts when the first replay does (lead-in trimmed), is cropped to the map and encoded at 24 fps (1.4 MB). `contrast.csv` has a route-over-water row: 4.40 in light, 5.01 in dark. | `route-draw.gif`, `contrast.csv` |

Not done in this pass: nothing from the list. The A15 frame-rate measurement is still for the checkpoint.

## Files

| File | Shows | Fixed after reviewing it |
| --- | --- | --- |
| `map--mobile-light.png`, `map--mobile-reduced-motion.png`, `map--desktop-light.png` | The light map: park and wood green, quiet white roads, `map-label` labels with no icons, the 5 px berry route on its white casing, the 12 px `primary` start dot with a casing, the credit line bottom right. The reduced-motion shot is complete straight away. | First screenshots showed a **flat grey box**: `maplibre-gl.css` outranked Tailwind's `absolute inset-0`, so the map container had no height and the canvas was clipped (the pixel tests still passed). The container now has an inline `position: absolute; inset: 0`. |
| `map--mobile-dark.png` | The dark map: genuinely dark (land `#121916`), pink route on a dark casing, mint start dot. | None. |
| `map-toggled-light--*.png`, `map-toggled-dark--*.png` (8 files) | The theme toggle on the dev page restyling the map in place (full style reload) and keeping the route. | None. |
| **`map-walked--mobile-light.png`, `map-walked--mobile-dark.png`**, and the desktop and reduced-motion ones | **Walked part at 30% under the revised rule**: a bold 5 px route-colour line from the start to the position dot, then a thin 3 px pale line for the rest of the loop. The boundary and the dot are obvious in both themes. | The earlier screenshots (70% remaining, no dot) were replaced. In the dark theme the thin line on its near-black casing is the quietest element on the map, but it reads clearly against the bold part. |
| `map-fallback--*.png` (4 files) | OpenFreeMap blocked: the map switched to the PMTiles fallback (a real `pmtiles://` archive built from the fixture tiles). The credit line reads "© OpenStreetMap contributors · Protomaps". Dark and light. | An early capture showed a gap in the route, taken while the GeoJSON route re-tiled after the style swap. Evidence waits for `areTilesLoaded()`. |
| `route-draw.gif` | The route drawing itself twice (about 1.3 s each for this 1.6 km loop), tiles already loaded, 24 fps, 360 px wide, cropped to the map, 1.4 MB. Converted from the Playwright video with ffmpeg. | The first clip ran the first draw over a blank basemap and had 3 s of lead-in; now it starts at the first replay. |
| `map-emulator.png` | The debug APK on `Medium_Phone_API_37.0` (cold boot, live tiles), from the first pass: the real map with the route, 60 fps idle. Not re-captured: this pass changes the walking rule and the draw gradient, which the web screenshots show. | The first emulator screenshot had the status bar overlapping the page title; safe-area padding added. |
| `contrast.csv` | **Route against park, wood, land and water, by sampling rendered pixels** in each project. Light: 4.33 / 3.68 / 5.26 / 4.40. Dark: 5.07 / 4.46 / 6.16 / 5.01. All at least 3:1; park, wood and land match DESIGN.md §1. | Water row added. |
| `bundle.txt` | Build sizes (shell unchanged: 96.18 kB gzip JS + 6.68 kB CSS, budget 150 kB; the map is `WalkMap-*.js`, a separate worker file and a lazy `pmtiles` chunk) and the 6× CPU-throttled frame times. | n/a |
| `bench-before.json`, `bench-after.json` | Raw frame times for 3 route draws and a pan, before and after the interpolate gradient. | n/a |
| `lessons.md` | This task's lessons, for the Orchestrator to merge. | n/a |

Not kept in git: the Playwright videos (`*.webm`).

## Acceptance

| Criterion | Result | Evidence |
| --- | --- | --- |
| Renders in both themes; route contrast per DESIGN.md | ✅ | `map--*.png`, `contrast.csv`, e2e |
| Route draws in about 1.6 s (1.2–2.0 s by length), instant with reduced motion | ✅ | unit tests (timing, easing, frames); e2e "draws over time" and the reduced-motion project; `route-draw.gif` |
| Separate chunk; shell ≤ 150 kB gzip | ✅ | `bundle.txt` |
| Pan on the A15 ≥ 50 fps | ⚠️ **not measured** (A15 not attached; at the checkpoint). Headless Chromium at 6× CPU throttling with software GL: 33 ms median frame in a pan and 33 ms in the draw. The emulator (software GL) gave 60 fps idle and 34 fps mid-drag. | `bundle.txt`, `bench-after.json` |
| Quiet labels, no POI icons, attribution always visible | ✅ | `style.test.ts`; e2e "credit line is always visible" |
| Fallback style switches automatically; tested | ✅ | e2e "switches to the PMTiles fallback, once"; `failover.test.ts`; `WalkMap.test.tsx` |
| While-walking rule from DESIGN.md §1 | ✅ | e2e "while walking…"; `map-walked--*.png` |

## How it works

- **Styles.** `style-light.json` and `style-dark.json` are generated by `apps/web/scripts/map-styles/fork-style.mjs` from the committed snapshot of OpenFreeMap's Positron (`node scripts/map-styles/fork-style.mjs`, then `prettier --write src/lib/map`). Only the seven DESIGN.md map tokens are used as colours. Green comes from the same allowlist as the loop scorer (`GREEN_ALLOWLIST`), so protected-area and heritage polygons are not painted green. The tile source stays `https://tiles.openfreemap.org/planet`.
- **Tokens.** The route colours are read from the `--ol-*` CSS variables once per draw or style load. The map follows `data-theme`, or the system theme, and swaps style on a change.
- **Route layers.** `RouteController` (`routeLayer.ts`): a 9 px casing and a 5 px line (round caps and joins), a `line-gradient` over `line-progress` for the draw (the source has `lineMetrics: true`), a walked layer on top, a 4 px `primary` track layer, a 12 px `primary` start/end dot with a 2.5 px casing, and the position dot. It re-adds everything after every style swap.
- **Helpers.** `flyToLoop(map, bounds)` (600 ms, a jump with reduced motion), `fitLine`, `setRoute(map, geojson)`, plus the `ref` handle: `replayDraw`, `setWalked`, `setPosition`, `setTrack`.
- **Fallback.** `fallback={{ pmtilesUrl }}` reuses our style on a PMTiles archive (so the archive must use the OpenMapTiles schema, which planetiler writes by default), or `{ styleUrl }` takes any style URL (`{theme}` is filled in). `BasemapFailover` fails over once (rules in the fix table). `data-basemap` on the map reports `loading | primary | fallback | failed`.
- **Credits.** The credit line is a real, always-visible element (not MapLibre's collapsing "i" control) with links; `extraAttribution` adds the GB line later.

## For T11

The route on the map is a picture. Loop cards and the walking screen need a **text alternative**: the distance, where the loop starts, and the main turns, so a screen-reader user (and anyone who can't see the map) gets the loop too.

## Deviations and open items

- **Dev page reachability.** T7's registry hasn't landed, so `/dev/map` only works with this local, uncommitted line in `apps/web/src/main.tsx` (after the other `if`s): `if (window.location.pathname === '/dev/map') Screen = lazy(() => import('./dev/Map'));`. `e2e/map.spec.ts` fails without it, until the registry serves `src/dev/Map.tsx`.
- **`no-raw-hex.test.ts` (T6's file) edited**: it skips the two map style files, which can't use CSS variables. `style.test.ts` replaces the guard.
- **Dependencies:** `maplibre-gl` 6.15.0 (SPEC §12), `pmtiles` 4.5.0 (the PMTiles reader behind the §12 fallback), `@types/geojson` 7946.0.16 (types only; already in core).
- **Preserve-drawing-buffer** is off in the app. The dev page turns it on with `?capture=1`, for tests.
- **Fallback archive.** No PMTiles extract exists on R2 yet; the setting is unused in the app until one does.
- **Error copy.** The boundary uses the DESIGN.md "No signal" line verbatim, which mentions loops; T7's `strings.ts` should give the map its own wording.
- **Benchmark caveat.** The frame times are software-GL numbers for comparing runs; they say nothing absolute about the A15.
