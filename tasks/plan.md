# Implementation Plan: Offlead release 1

> **Inputs:** [`docs/spec/SPEC.md`](../docs/spec/SPEC.md) ·
> [`DESIGN.md`](../DESIGN.md) · **Created:** 2026-10-27 · **Status
> (2026-10-28, late):** W0–W6 are built and merged, plus the launch audits'
> first passes (accessibility, privacy and GDPR, security, SEO, spend). What
> remains is blocked on the founder: the real Checkpoint D walk, accounts
> (Play, Meta App ID, Sentry DSN), the GraphHopper host, the domain, Teemo's
> drawing, legal facts, and approving D1 migrations 0005/0006. **Resume from
> "Next steps (resume here)".**

## Progress log (2026-10-27)

### Build status

| Item                                                                                                                   | State                                                                                                                                  | Where                                      |
| ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| Spec, DESIGN.md, plan                                                                                                  | Approved                                                                                                                               | `docs/spec/SPEC.md`, `DESIGN.md`, `tasks/` |
| Repo and CI                                                                                                            | Private `github.com/JrobT/offlead`. CI runs lint, format, typecheck, unit, Playwright e2e (video), gitleaks and audit; green on `main` | `.github/workflows/ci.yml`                 |
| W0: T1 workspace and contracts                                                                                         | Merged                                                                                                                                 | `docs/evidence/T01/`                       |
| W1: T2 CI · T3 `/loops` Worker · T4 scoring · T5 Android recording test · T6 tokens and UI kit · T22 dog-data pipeline | All merged after Opus code review (plus Opus security audit for T3, Sonnet visual review for T6) and their must-fixes                  | `docs/evidence/T02` … `T22/`               |
| Tests on `main`                                                                                                        | 83 core, 61 pipeline, 62 worker, 52 web unit tests; 7 JVM; 56 e2e (stable 112/112 with each run twice)                                 | `pnpm test`, `pnpm test:e2e`               |
| Shell bundle                                                                                                           | 96 KB gzip (budget 150 KB)                                                                                                             | `pnpm build`                               |

### Checkpoint A (go / no-go); full pack in `docs/checkpoints/A.md`

- **Decisions approved by the founder:**
  1. The quality bar (hide loops that are mostly out-and-back, ≥ 25%, or
     barely green, < 15%; show fewer). Implemented in `pickBest`.
  2. The T14 native journal inside the location service.
  3. `proj4` for the pipeline only.

  These are SPEC decisions 42–44.

- **Assumption 1 (loop quality): passed on live data.** openrouteservice
  overshoots the requested length (median 1.21×, 1.40× at 1.4 km).
  Calibrating requests to `target ÷ (1.025 + 0.54/km)` with 8 candidates
  gives 18/20 sets with ≥ 3 loops in ±10%, 12/20 showing 3 loops after the
  quality bar, and a median pick 41% green. Evidence:
  `docs/evidence/CPA-live/`.
- **Assumption 2 (screen-off recording):** passed on the emulator (gap 4.9 s,
  distance −0.53%, kill loses 0.8 s). A real A15 walk is pending.
- **Founder's home loops** (start point kept only in the git-ignored
  `pipeline/out/starts-home.json`):
  - 40 min gives 3 loops (2.91 km at 40% green; 2.91 km at 31%; 3.04 km at
    25%). 20 min gives 1, 60 min gives 2, 5,000 steps gives 2.
  - The GPX and renders are **local only** (git-ignored): `pipeline/out/home/`,
    `pipeline/out/home-gpx/`, `pipeline/out/home-renders/`,
    `pipeline/out/starts-home.json`.
- **Founder's phone:** Samsung Galaxy A15 5G, **SM-A156B, Android 16**.
  Its adb serial is never written down; read it with `adb devices`.
  - The debug APK (spike T5, built from `main` @ `ca170df`) is installed.
  - The three GPX files are in `/sdcard/Download/Offlead/` on the phone.
  - The founder has installed Organic Maps to follow the GPX loops. The app
    launch on the real phone is not yet visually confirmed: the phone was
    locked when screenshotted.

### Founder's first real walk (2026-10-27)

- **Recorded on the A15** with the T5 test app: 43.3 min, 3,002 fixes about
  every 0.9 s, **longest gap 8.8 s** (bar ≤ 30 s). Track pulled to the
  git-ignored `pipeline/out/walks/`.
- **The founder walked their own route, not the generated loops:** a big
  circuit along the green edges, which is a ground-truth example of a "good
  loop". It has been given to the router spike as a private reference.
- **GPS quality:** median accuracy 4 m, p90 22 m, max 157 m, with jumps of
  up to 59 km/h.
  - The app-filtered distance (5.5 km) was inflated; re-smoothed with my quick
    method it seemed **about 4.9 km, about 6.8 km/h**; the core batch's
    tested filter (within 1.4% on synthetic walks) puts it at **about
    4.11 km, about 5.7 km/h** after the review fixes (detour-safe, with gap
    bridging), which is the best estimate so far. A route of known
    length would settle it, much faster than the 4.3 km/h
    default.
  - **T12/T14 must add** an accuracy gate (≤ 20 m) and a speed gate
    (≤ 15 km/h). Pace calibration (T21) matters for this founder.
- **The screen was off, phone in a pocket, for most of the walk** (founder
  confirmed), so screen-off recording passes on the real A15.
- **Battery:** Android attributes about 6.75 mAh to the app since the last
  charge (about 0.1% of 5,000 mAh, under-counting GPS); estimated 0.5–1% per
  40 min. A measured before/after reading is optional on a later walk.

### Router decision (2026-10-27)

- **Founder approved self-hosted GraphHopper (SPEC decision 45)** after the
  router spike's side-by-side maps.
  - **At the founder's route length:** park paths 57–73% vs ORS 23%;
    roads 25–31% vs 71%.
  - **BRouter:** no loop passed the checks.
  - **Park waypoints:** few pass, spurs.
  - Evidence: `docs/evidence/ROUTER/` (London); the home-area maps are local
    in `pipeline/out/router-spike/`.
- **Open gap:** no router reproduces the founder's own circuit (round, along
  water and corridor edges). The scoring also over-rewards loops that head
  straight for one big green space and come back the same way.
  **GraphHopper tuning task (now)** uses the founder's walk as the
  reference.
- **New tasks this creates:**
  - **T3b GraphHopper service:** packaging (jar or container), weekly UK
    graph build in CI, a private endpoint behind the Worker, health check,
    and the ORS fallback.
  - **Hosting choice (founder):** Oracle Always Free (£0, idle-reclaim risk)
    vs a small paid VPS (about €9–11 a month).
  - The W2 Worker batch switches `/loops` to GraphHopper first.

### W2 and W3 (2026-10-27 to 28)

| Work                    | Result                                                                                                                                                                | Evidence                     |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| W2                      | T7 shell, T8 map, T17 share cards, core walk logic, Worker batch, router spike, scoring: all merged                                                                   | `docs/checkpoints/B.md`      |
| GraphHopper wiring      | Tuned server profile `foot_green_tuned`, `round_trip.points` 4, spread headings; spur radius 14 m; `services/graphhopper/` (config, models, README; no deploy)        | `docs/evidence/GH-WIRE/`     |
| GraphHopper calibration | Request 0.75 × target; up to 45 min the Worker draws 12 and returns the 8 nearest the window; cache key `loops/v4`                                                    | `docs/evidence/GH-CAL/`      |
| T9 goal screen          | Chips, Time/Steps, last goal remembered, location explainer, postcode fallback via `/geocode`                                                                         | `docs/evidence/T09/`         |
| T10 loops hook          | `useLoops` per `features/loops/contract.ts`: scoring, variety (7 days), off-lead estimate, naming, Dexie; one top-up, **two up to 45 min**; `/loops` limit 9 a minute | `docs/evidence/T10/`         |
| T11 loop cards          | Sheet (peek, half, full), scroll-snap carousel, fly 600 ms and draw, every state, 3 taps                                                                              | `docs/evidence/T11/`         |
| Device rig              | `scripts/device-rig.sh`: GraphHopper (founder-area graph, git-ignored) and the Worker on the Mac, `adb reverse`, debug APK with `VITE_API_BASE`; `--stop`             | `docs/evidence/RIG/`         |
| CI                      | Map e2e made deterministic (fake clock, app signals), CI-only 2 workers and 60 s timeout; carousel e2e scrolls with the wheel (CDP gestures do nothing on Linux)      | `docs/evidence/CI-E2E/`      |
| Tests on `main`         | core 318 (+1 skipped), pipeline 87, web 398, worker 472 unit tests; 408 e2e (375 pass, 33 expected skips)                                                             | `pnpm test`, `pnpm test:e2e` |

### Checkpoint B: founder skipped the review; phone checks done on 2026-10-28

- **Both themes on the A15:** `/dev/ui` and the loops screen look right in
  light and dark (screenshots local only, `pipeline/out/checkpoint-c/`).
- **Map pan on the A15:** **60 fps average, p95 frame 16.8 ms, no frame over
  33 ms** while panning with real touches (target ≥ 50 fps). Measured with a
  `requestAnimationFrame` counter over CDP.
- Founder look review against the moodboard: **skipped by the founder.**

### Checkpoint C: ran on the founder's A15 (2026-10-28); full pack in `docs/checkpoints/C.md`

- ✅ **Real goal → real loops from home:** 40 min gave 3 loops (2.7–2.9 km).
- ✅ **Swipe:** the map flies to each loop and draws it.
- ✅ **3 taps** (chip, card, Start walk) reach the walking placeholder with
  the chosen loop.
- ✅ **Time to cards: 1.2–5.0 s** over 7 successful loads (p90 about 5 s;
  target < 10 s). Shuffles took 0.4–2.3 s.
- ⚠️ **20 min gave only 2 loops** (partial), both times.
- ⚠️ **5 of 17 rapid tries hit "Busy morning"** (the 9 a minute limit).
- ⏳ **Founder review of the loops** ("considered", not "nearest park"):
  pending. The loops shown were 49% green, "Off-lead unlikely" (loop 1);
  one with a short dead-end tail (loop 2); one that crosses itself with two
  small lollipop spurs through estate streets (loop 3).

### Fixes from Checkpoints B and C (do these first)

Each has a bug ID for commits and evidence. Phone screenshots that show the
founder's area stay in the git-ignored `pipeline/out/checkpoint-c/`.

| ID  | Severity            | What happens                                                                                                                                                                                                                                                                                             | Change to make                                                                                                                                                                                                                                                      | Where                                                                      |
| --- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| C1  | High                | At the A15's text size (font scale 1.3, density 480) the loop card doesn't fit the half sheet: distance and time stack vertically, and the green and off-lead badges are hidden behind Shuffle and Start walk.                                                                                           | Size the half snap to the card's measured height (never cut a card); keep distance and time side by side, wrapping only when they truly can't fit; add e2e at 130% and 200% text that asserts the badges are visible above the buttons.                             | `ui/Sheet.tsx`, `features/loops/LoopCard.tsx`, `e2e/j1-find-loop.spec.ts`  |
| C2  | High                | The first loop isn't framed: its bottom is hidden behind the sheet and the map credits. (T10 saw this too; T11's e2e passed only at default text size.)                                                                                                                                                  | Fit padding from the sheet's real top edge (ResizeObserver), plus the credits height; re-fit when the sheet snaps or resizes; e2e at 130% text checks the whole loop is above the sheet.                                                                            | `features/loops/LoopOptions.tsx`, `lib/map/*`                              |
| C3  | Medium              | The map credits box is large: it covers the route, and at the full snap it overlaps the Back button.                                                                                                                                                                                                     | Compact attribution (an "i" button that expands; OSM permits this on small screens), placed clear of Back and the sheet.                                                                                                                                            | `MapCredits`, `lib/map/*`                                                  |
| C4  | Medium              | After panning away there is no way back to the loop except swiping cards.                                                                                                                                                                                                                                | A re-centre button on the map (shown once the loop is out of view) that re-fits the selected loop.                                                                                                                                                                  | `features/loops/LoopOptions.tsx`                                           |
| C5  | Medium              | With Location switched off on the phone, tapping a chip says "No problem. Type a postcode…", as if the founder had refused.                                                                                                                                                                              | Tell "location off" from "refused": say location is off, offer to open the phone's location settings (check whether `@capacitor/geolocation` exposes this; any new plugin is an ask-first dependency), keep the postcode field as the fallback. New DESIGN.md copy. | `features/walk/startPointApi.ts`, `GoalScreen.tsx`, `lib/platform/*`       |
| C6  | High                | 20 min from home gave only 2 loops both times; the calibration was fitted on London only.                                                                                                                                                                                                                | Run `pipeline/spikes/gh-calibrate.ts` against the founder-area graph through the rig (outputs git-ignored); then tune the short-loop calibration, pool size or window for real suburban starts. Report only aggregates.                                             | `apps/worker/src/router/graphhopper.ts`, `select.ts`                       |
| C7  | Medium              | Normal brisk use hit "Busy morning" in 5 of 17 tries: a load can take 3 `/loops` calls (first + two top-ups) and a shuffle up to 3, against 9 a minute. The D1 hourly limit (30 per install) would allow only about 10 loads an hour once `installHash` is sent.                                         | Count a load's top-ups as one limiter unit (the hook sends a request id; the Worker charges the first call only, capped at 3 calls per id), or raise the minute limit; re-check the hourly limit.                                                                   | `apps/worker/src/loops.ts`, `limits.ts`, `features/loops/useLoops.ts`      |
| C8  | Reviewed 2026-10-28 | Founder reviewed the 20-min home loops: fine. Pink (36% green, 25% road) takes a nice grassy path; blue (31%, 35% road, 1 self-touch) goes through the local park but adds a pointless little loop; orange (19%, 39% road) is the weakest, mostly streets. The app's ranking matched this order exactly. | Cut small closed detours (a self-touch enclosing a short sub-loop, say under 200 m) out of a loop, like spur trimming, or penalise them harder; keep the green and road weights as they are.                                                                        | `packages/core/src/shape.ts`, `scoring.ts`, `services/graphhopper/models/` |
| C9  | Low                 | `/dev/*` pages ignore safe-area insets: the title sits under the status bar and the bottom under the nav bar.                                                                                                                                                                                            | Wrap dev pages in the app's inset layout.                                                                                                                                                                                                                           | `app/dev/*`                                                                |
| C10 | Low                 | At font scale 1.3 the goal heading takes 3 lines and pushes the chips down.                                                                                                                                                                                                                              | Check at 200% text; consider a smaller display size on narrow screens.                                                                                                                                                                                              | `features/walk/GoalScreen.tsx`                                             |

**Carried over (smaller, already known):**

- **C8 small detours (fix later, with other work):** cut a short closed
  detour out of a loop (a self-touch enclosing a sub-loop under about
  200 m), as spur trimming does, so a loop like the founder's "blue" keeps
  the park without the pointless little loop. Fold it into the next task
  that touches core scoring or shape (`packages/core/src/shape.ts`,
  `scoring.ts`), e.g. T23 or the loop quality work; re-run
  `pipeline/spikes/c8-home-loops.ts` before and after.
- `updateSettings` doesn't republish to `useSettings`; T9 works round it with
  a module cache in `features/walk/goal.ts`. Make it republish and remove
  the cache.
- react-aria's pending Button leaves an unnamed `role="img"` in its live
  announcer (axe); one J1 test excludes it. Fix in `ui/Button.tsx`.
- The off-lead estimate saturates for big parks (`OFF_LEAD_FULL_M` 500 m).
  Tune against the founder's 10 known parks.
- ~~The "ready" copy is plain~~ done (task/carried-smalls): a line under it,
  "Passes Mount Pond.", only when the map data names a place the loop passes that
  its name doesn't already say (needs founder sign-off; DESIGN.md §9).
- ~~New error copy needs founder sign-off~~: signed off 2026-10-28 ("Teemo
  couldn't fetch loops just now. Try again in a moment."
- ~~`installHash` is not sent yet~~ done: required on `/loops` (core schema and
  Worker); `/reports` and `/events` already required it.
- Worker CPU time with the 12-loop pool is unmeasured against the free
  plan's 10 ms (`OVERSAMPLE_FACTOR` in `select.ts` turns the pool off).

**Waiting on the founder:**

- ~~History rewrite~~ done 2026-10-28: the phone serial is gone from every
  commit on `main` (filter-branch over `5fb621e..`, force-pushed), and the
  merged `ci/stable-map-e2e` branch is deleted. GitHub still keeps PR #1's
  own ref (`refs/pull/1/head`) with the old commits; only GitHub Support can
  purge it (private repo).
- Approve the **CI workflow change:** `pull-requests: read` for gitleaks (it
  fails on PRs) and sharding e2e into two jobs (about 17 → 8–9 min).
- Review the home loops (C8).
- **Strict Shape bar (off):** on, it would also hide loops with more than 2
  self-touches (`messy_shape`) or over 60% road (`mostly_roads`, only with way
  kinds). On the 20 fixture sets it shows 24 loops instead of 29, and the 5 it
  hides are all over 60% road (`docs/evidence/SCORING/README.md`, the strict-bar
  spike files). Cost: fewer loops, so more "only two" sets, in areas with few paths.
  Say yes or no; `PickOptions.strictShape` stays false until then.
- ~~R2 enabled in the Cloudflare dashboard~~ done 2026-10-28 (Wrangler is logged in; `cf` CLI
  installed and logged in).
- Accounts with lead time: **Google Play developer account** (identity
  checks, then a 14-day closed test with 12+ testers), testers, Meta App ID,
  Sentry DSN, GraphHopper hosting choice.
- Checkpoint A leftovers: walk the 3 home loops and say which you'd pick;
  the 40-minute screen-off walk with the battery above 60%.

### Fix wave W3.5 and W4/W5 (2026-10-28): what landed

Seven builders ran at once in worktrees against contracts written first
(`Walk.recording` drafts, `GeoProvider.journal`/`updateNotification`,
`SUMMARY_PATH` + `finishWalk`, stubs for `OffRouteNudge`, `useWayHome`,
`PowerNotice`, `prefetchLoopTiles`). Evidence in `docs/evidence/<ID>/`.

| Item                  | Result                                                                                                                                                                                                                                                                                                                                  | Evidence  |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| C1–C4 loops screen    | Half snap fits the card (stats side by side, `title` size when they'd wrap); framing re-fits when the sheet or credits change; credits are an "i" in the Back row; `lib/map/RecenterButton.tsx`. Emulator check at font scale 1.3                                                                                                       | `C1-C4/`  |
| C5, C9, C10 + carried | `GeoError` `off` with "Open location settings" (Android, `OffleadNative.openLocationSettings`); `/dev` inset layout; smaller goal heading under 480 px (2 lines at 130%); `updateSettings` republishes (goal cache gone); Button owns its pending state (axe exclusion gone)                                                            | `C5-C10/` |
| C6 short loops        | **Partly fixed.** Up to 45 min the Worker returns all 12 generated loops. Near home 20 min: 3 loops in 45% of loads (was 32%). Cause: 43% of right-length 20-min loops are under the 15% green bar; calibration changes did nothing                                                                                                     | `C6-C7/`  |
| C7 rate limit         | One limiter unit per load or shuffle (request id; follow-ups free, max 2, recorded only after all limits pass). Brisk replay: busy 1/17 (was 7/17)                                                                                                                                                                                      | `C6-C7/`  |
| `installHash`         | Weekly-salted SHA-256 of the install id, sent on `/loops`                                                                                                                                                                                                                                                                               | `C6-C7/`  |
| Worker CPU            | Spur trimming removed from selection: ~2 ms cold, < 1 ms warm (was 6.8–9.5 ms of 10 ms). Node numbers; confirm with `wrangler tail`                                                                                                                                                                                                     | `C6-C7/`  |
| T12 walking screen    | Recorder (draft before watch, raw fixes saved ≤ 5 s, filter, progress, pause, auto-end, End confirm, weak-GPS banner, wake lock), recovery prompt and journal fold. 40-min fixture +0.92%                                                                                                                                               | `T12/`    |
| T13 off-route         | Nudge arrow + haptic + one announcement per episode; way home via `/route-home`; `@capacitor/haptics` 8.0.2                                                                                                                                                                                                                             | `T13/`    |
| T14 Android           | The app's own foreground location service (from the plugin's MIT code; plugin removed, `play-services-location` 21.0.1 direct): journal written on the service thread, live notification, recording survives swipe-away, tile prefetch to Cache Storage, `PowerNotice`. Emulator: 11 min screen-off, gap 4.7 s, −0.71%, kill lost 2.4 s | `T14/`    |
| T15 summary           | Count-up stats, confetti once, favourites, "Save anyway?" under 5 min; green and parks from the walked loop when ≥ 60% of the track is within 40 m of it                                                                                                                                                                                | `T15/`    |

**Fixed at merge:** Android `LOCATION_OFF` → `GeoError('off')`; launch
recovery no longer clears a draft's journal (clearing an unwatched journal
stops the native recording), and Save in the recovery prompt folds the
journal again first.

**Open from this wave:**

- **C6 decided (decision 48):** 10% green bar up to 45 min, greener loops
  first (`minGreenShareFor`, `pickBest` tiers).
- Fixed on `task/android-offline`: `navigator.onLine` is always true in the
  Android app, so `lib/platform/network.ts` asks `OffleadNativePlugin`
  (`ACCESS_NETWORK_STATE`, validated network only) instead.
- Debug builds log coordinates through Capacitor's bridge: keep A15 logcat
  out of git; check release logging before T28.
- At 130% the map strip above the half sheet is ~190 px; moving "Dog spots
  aren't mapped…" into the full-snap details would help (copy decision).
- ~~`installHash` optional; `excludeSeeds` cap (64) wastes a call~~ done: the cap is
  256 (`MAX_EXCLUDE_SEEDS`; 30 charged loads an hour x 6 to 12 seeds, and the worst case
  body is under the 2 KiB limit). Past 64 the client dropped its lowest seeds, so the
  Worker, which picks the lowest free seeds, handed back loops already shown.
- New copy (location off, way home, recovery, summary, power notice):
  signed off by the founder 2026-10-28.
- ~~`loopStrings.walking` is unused since T12~~ removed (the only dead T12 string).

### A15 pass on the merged build (2026-10-28)

Font scale 1.3, from home through the rig. Screenshots show the founder's
area and stay out of git.

- **Works:** C10 heading (2 lines); C1 card fits, stats side by side,
  badges above the buttons; C2 loop framed; C3 "i" credits; C4 re-centre
  after a pan; Start walk → foreground service (type location) and
  notification; recording continued with the screen off and the phone
  dozing; killed mid-walk (reinstall) → "Resume or save your walk?" with
  the track; Resume; End early confirm; summary; on end the notification
  and journal are cleared.
- **Fixed after the pass:** the notification froze (the page sent plain
  text; it now sends `{time}`/`{distance}` templates plus `pausedMs`); the
  walking screen's full credits box (now the "i"); stacked cards over the
  map (one at a time: off-route nudge, then Battery saver, then the
  Samsung tip); the End-early dialog under the nav bar; the summary
  borrowing the loop's 49% green for a 40 m walk (now needs 15% of the
  loop).
- **Open:** the notification's distance is the service's own estimate and
  drifts up with GPS jitter while standing (30 m vs 10 m on screen).
  Battery saver was on on the phone: turn it off for the real walk.
- **CI:** the e2e job (552 tests) no longer fits in one 30-minute job; it
  is cancelled at the limit. Needs the founder's decision on the CI change
  (shard into 2 jobs, or a longer limit). Everything else in CI passes;
  the full suite passes locally, and the walking spec passes at 8× CPU
  throttling.

### W6 and the launch audits (2026-10-28): what landed

Built in parallel worktrees; evidence and reports in `docs/evidence/<ID>/`
and `docs/audits/`.

- **T19** Walks tab and detail · **T20** Stats tab · **T21** Settings and
  data controls (Delete all data also clears journals, caches and, on
  Android, WebView data) · **T16** off-lead question on the summary and
  "Walkers say" on cards · **T23** dog pins and off-lead estimate (data via
  `VITE_DATA_BASE`, unset = off) plus the **C8** small-detour cut · **T18**
  share delivery (Instagram Stories needs the Meta App ID) · **T24**
  counters and Sentry (off until `VITE_SENTRY_DSN`) · **T27 pages**
  (landing, privacy, terms drafts with `[FOUNDER: …]` gaps) · **T3b**
  GraphHopper image, weekly build, private endpoint (no host yet).
- **T33** spend guards: `/data` R2 read path behind the cache with daily
  caps and `DATA_SERVING` (production off); global daily caps and D1 write
  budgets on every endpoint; kill switches; `apps/worker/scripts/abuse.ts`.
  Worst case at all caps: $0, within every free allowance.
- **T31** security: no open high or medium; IPv6 limits by /64, CSP and
  headers, R8, `pnpm audit` clean. CI hardening recommended in
  `docs/audits/security.md` (workflow edits are ask-first).
- **T30** privacy: inventory and fixes (Sentry scrubbing, coarse boxes,
  POST geocode, reports anonymous after a day, loop purge, counts opt-out).
- **T32** SEO: Lighthouse 100 on the landing page; domain items open.
- **T26** accessibility: audit (2 blockers, 6 serious, 11 minor) and fixes;
  open: phone pan/zoom buttons, TalkBack on the A15, perf and bundle check.

### Next steps (resume here)

**Who:** Offlead is Jack Trute's personal app, under the made-up trading
name ProperApps, built to gauge interest. Older entries say "founder"; read
it as "owner". No domain until it works (free `pages.dev` / `workers.dev`),
no Meta App ID (system share sheet), Claude drew Teemo (SVG + Motion).

**Live (2026-10-28):** `https://offlead.pages.dev` and
`https://offlead-worker-production.offlead-worker.workers.dev` (deploy steps
in `docs/runbook.md`). D1 `offlead` (WEUR) has 0001–0006; R2 bucket
`offlead-data` is empty with `DATA_SERVING` off; budget alerts at $0.01, $1
and $10. Signed release AAB builds (keystore `~/.android/offlead-upload.jks`,
outside the repo).

**Built today, beyond W6:** Teemo SVG (lazy Motion layer), icons and Play
graphics and screenshots, sharing via the system sheet, Android offline
detection, the Walk first load at 141 KB (budget test in `pnpm test`),
accessibility leftovers, two Opus code reviews and all their must- and
should-fixes (`docs/reviews/`), per-address cap shares, routing that
survives D1 errors, the parks loader (28,845 GB parks incl. public gardens,
6 days at 10k rows a day), stale-chunk recovery after deploys.

1. **Owner decisions waiting:**
   - ~~Apply 0007 and start the parks load~~ done 2026-10-28 (owner
     approved): 0007 applied; 25,000 of 28,845 GB parks loaded (50 of 58
     batches). The last 8 batches need one more run of the loader after
     00:00 UTC (`docs/runbook.md`), then 0007's backfill. The desktop
     scheduled task was dropped as unreliable.
   - **Later (low priority, owner approved 2026-10-28):** a parks step in
     the weekly GitHub Actions dog-data workflow: after the rebuild, load only
     what changed (`parks:batches --since`), with the loader's progress kept
     in D1 instead of a local state file. Needs a Cloudflare API token scoped
     to D1 edit on `offlead`, saved as a GitHub secret (the owner creates it;
     write the steps). Until then, refresh by hand now and then; the table
     only gates which parks can be reported on.
   - Sentry: native Android crash reports are off (they skipped the
     scrubber); keep it so?
   - Dexie index on `recording` so the Walks list stops loading every walk
     (schema change).
   - Copy sign-off: the "Passes …" line and the "Offlead was updated" notice
     (DESIGN.md §9).
   - Privacy: contact email; how long to keep aggregate daily counters.
   - Sentry setup (restart Claude Code, `/mcp`, org `properapps`); Google
     Play account; GraphHopper host (loops use openrouteservice until then).
2. **Final testing (the very end, with the owner and the A15):** the
   40-minute screen-off walk (Checkpoint D), TalkBack walkthroughs, C5
   Location off, summary Save, share, the signed release APK smoke test,
   battery (`batterystats`), then T28's closed test.

### Known environment gotchas (also in `docs/evidence/lessons.md`)

- **Android builds** need `JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home`
  and `ANDROID_HOME=$HOME/Library/Android/sdk`, because `local.properties` is
  git-ignored.
- **Emulator checks:** cold-boot with `-no-snapshot`, then install, launch and
  check in one session. Read the launch activity from `aapt dump badging`.
- **Samsung A15 over USB:** adb only appears once **Auto Blocker** is off
  (Settings → Security and privacy → Auto Blocker, or its "Block commands
  via USB cable" option), and developer mode has been reset (off, restart,
  on, revoke authorisations, replug). Auto Blocker may re-enable itself
  after about 30 minutes, so reinstall builds promptly. The founder should
  turn it back on after testing.
- **Geocoding:** the ORS key is refused by the HeiGIT Pelias geocoder; use
  postcodes.io for UK postcodes.
- **Supply chain:** `minimumReleaseAge: 4320` (3 days), no exclusions.
  `undici` is overridden to 7.30.1 (GHSA-xjj6-f33q-929c).
- **The pipeline data build** is `pnpm pipeline:build` (`data:build`), never
  `build`.
- **Device rig:** run with `bash scripts/device-rig.sh` (not `zsh`), from the
  repo root; `adb` is at `~/Library/Android/sdk/platform-tools/adb` (not on
  `PATH`). The phone must be **unlocked** and **Location on**; the founder
  unlocks it. Drive the WebView over CDP: `adb forward tcp:9333
localabstract:webview_devtools_remote_$(adb shell pidof app.offlead)`, then
  `Runtime.evaluate`. Taps by coordinate: screenshots are 1080×2340.
- **The A15 runs font scale 1.3 and density 480:** test layouts at 130% text.
- **Local gate before every commit:** `pnpm lint && pnpm format:check &&
pnpm typecheck && pnpm test && git commit` (CI also runs `format:check`).
- **R2 is live (2026-10-28) and must never cost the founder money.** No
  agent or script reads, lists or writes the real bucket without the
  founder's OK for that run; development and tests use local files or
  Wrangler's local R2. The weekly `dog-data` publish stays off (no
  `CLOUDFLARE_API_TOKEN` secret) until T33's guards and billing alerts are
  in and the founder approves it. Any app read path goes through a cache
  (T23).
- **Wrangler** lives in the worker package: `pnpm --filter @offlead/worker
exec wrangler …`. It is logged in to the founder's Cloudflare account.

## Overview

Release 1 of Offlead is a React + Vite single-page app, wrapped for Android
with Capacitor, with a free Cloudflare Worker behind it.

**What a user can do:**

1. Enter a time or step goal and get 3 green dog-walk loops from their door.
2. Follow and record the walk. On Android this works with the screen off.
3. Answer an optional off-lead question and share the walk to Instagram
   Stories.
4. See their history and stats, stored on the device.

**How the work is sliced:**

- Each task in Phases 2–5 delivers one usable piece of a journey (J1–J4 in
  the spec).
- The two riskiest assumptions are tested first: loop quality and
  screen-off recording on the Samsung A15.

## Architecture decisions (from SPEC §12, §17)

- **One codebase:** a React 19 / Vite 8 SPA, packaged for Android with
  Capacitor 8.
  - Screen-off recording uses `@capacitor-community/background-geolocation`
    as a foreground service started by the user.
  - The app must never request `ACCESS_BACKGROUND_LOCATION`.
- **Pure domain logic** lives in `packages/core`: goal conversion, loop
  scoring, off-route detection, stats and pace. It's tested with Vitest and
  imported by the UI, never the other way round.
- **Server:** a Cloudflare Worker (Hono + Zod).
  - It proxies openrouteservice (the key stays in Worker secrets), stores
    off-lead reports and counters in D1, and keeps the Worker free of
    scoring work (10 ms CPU limit).
  - **The client does the scoring.**
- **Maps:** MapLibre with the OpenFreeMap global basemap, in forked light and
  dark styles. Dog pins come from per-country PMTiles on R2 (GB at launch),
  built by a weekly GitHub Action.
- **Storage:** Dexie (IndexedDB) on both platforms, with a schema ready for
  upload in release 2.
- **UI:** design tokens from DESIGN.md as Tailwind 4 `@theme` variables, with
  our own components and React Aria for accessible behaviour. No
  component-library look.
- **Teemo:** a placeholder first; the founder's Rive art drops in later
  (Task 25). No task waits on the art.

## Evidence and self-review (applies to every task)

Founder requirement: **every task is checked with screenshots or video, and
every workflow is tested, not just unit-tested.** A task isn't done until
its evidence is captured, reviewed and logged.

**What to capture:**

| Surface                | Evidence                                                                         | How                                                                                                        |
| ---------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| **Web UI**             | Screenshots in light and dark, at 375 px and desktop, plus reduced motion        | Browser pane screenshots, and Playwright `screenshot` in the e2e specs                                     |
| **Web workflows**      | A video of each journey (J1–J4) as the e2e test runs                             | Playwright `video: 'on'` and `trace: 'on'`; the webm files are kept                                        |
| **Android flows**      | Screenshots and screen recordings                                                | The emulator (`Medium_Phone_API_37.0`) for the UI flow; `adb shell screencap` and `adb shell screenrecord` |
| **Android real-world** | A screen recording plus the recorded track exported as GeoJSON and battery stats | The Samsung A15 over USB (`adb shell dumpsys batterystats`)                                                |
| **Worker / API**       | Request and response transcripts                                                 | `curl` against `wrangler dev`, saved                                                                       |
| **Data / spikes**      | Map renders of the generated GeoJSON, plus a CSV summary                         | A screenshot of the GeoJSON rendered on our own map page                                                   |

**Where evidence goes:**

- Files go in `docs/evidence/T<nn>/`.
- Large videos stay out of git. They're kept locally and uploaded as CI
  artifacts; `docs/evidence/T<nn>/README.md` lists them.

**The self-review loop for every task:**

1. Capture the evidence.
2. Compare it against the acceptance criteria and DESIGN.md (tokens,
   spacing, states, copy, contrast).
3. List the deviations, fix them, and capture again.
4. Log what was wrong and the lesson in `docs/evidence/lessons.md`, and
   reread it at the start of each task so mistakes aren't repeated.

**Every checkpoint** reruns the full journey end to end, with video, on the
web and on the Android emulator, and on the A15 from Checkpoint C onward.
The checkpoint summary to the founder includes the key screenshots or
video.

## Agent orchestration (parallel build)

Founder requirement: build with **many parallel subagents, each on the
right model and effort level**, making full use of an M5 Max with lots of
RAM. This section is the operating model.

### Roles

| Role                                | Model · effort                                                     | Agent type                                 | Responsibilities                                                                                                                                                                                                                                               | Isolation                      |
| ----------------------------------- | ------------------------------------------------------------------ | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| **Orchestrator** (the main session) | Opus 5.5 · high                                                    | main                                       | Plans the waves; writes the shared contracts (`packages/core/src/api.ts`, the Dexie schema, the platform interfaces); owns the shared files; merges branches; runs checkpoints; keeps `lessons.md`; talks to the founder and asks for keys when they're needed | `main` checkout                |
| **Hard-logic builder**              | Opus 5.5 · high (**xhigh** for T4, T5, T14)                        | `general-purpose`                          | Geometry and scoring, native Android (Gradle, Kotlin, foreground service), off-route and progress algorithms, the Instagram plugin                                                                                                                             | Own git worktree               |
| **Feature builder**                 | Sonnet 5.5 · medium (**high** for T3, T8, T11, T12, T17, T23, T25) | `general-purpose`                          | Vertical UI and API slices built to DESIGN.md                                                                                                                                                                                                                  | Own git worktree               |
| **Test engineer**                   | Sonnet 5.5 · medium                                                | `agent-protocols:test-engineer`            | Writes Playwright and Vitest specs straight from the acceptance criteria, in parallel with the builder (test-first)                                                                                                                                            | Builder's worktree, tests only |
| **Evidence runner**                 | Haiku 5.5 · low                                                    | `general-purpose`                          | Runs the e2e tests with video and trace; takes screenshots in the 4 variants (light, dark, 375 px, reduced motion); runs `adb screencap` and `screenrecord`; compresses clips with ffmpeg; writes `docs/evidence/T<nn>/README.md`                              | Read and run only              |
| **Visual reviewer**                 | Sonnet 5.5 · medium                                                | `general-purpose` (vision)                 | Compares the screenshots against DESIGN.md (tokens, spacing, states, copy, contrast) and returns a numbered list of deviations                                                                                                                                 | Read only                      |
| **Code reviewer**                   | Opus 5.5 · high                                                    | `agent-protocols:code-reviewer`            | Reviews every branch before merge on five axes: correctness, readability, architecture, security, performance                                                                                                                                                  | Read only                      |
| **Security auditor**                | Opus 5.5 · high                                                    | `agent-protocols:security-auditor`         | Every Worker task (T3, T9, T13, T16, T24, T27): validation, rate limits, CORS, no coordinates in logs, secrets                                                                                                                                                 | Read only                      |
| **Accessibility specialist**        | Sonnet 5.5 · high                                                  | `agent-protocols:accessibility-specialist` | Checkpoints C, E, F and G; TalkBack and keyboard walkthroughs                                                                                                                                                                                                  | Read only                      |
| **Performance engineer**            | Sonnet 5.5 · high                                                  | `agent-protocols:performance-engineer`     | T26 and Checkpoint G: bundle size, cold start and fps on the emulators and A15                                                                                                                                                                                 | Read only                      |
| **Chore agent**                     | Haiku 5.5 · low                                                    | `general-purpose`                          | Version lookups, lint and format fixes, ticking `todo.md`, docs updates                                                                                                                                                                                        | Own worktree                   |
| **Explorer**                        | Haiku 5.5                                                          | `Explore`                                  | Finding code and conventions across worktrees                                                                                                                                                                                                                  | Read only                      |

### The loop for each task (runs in parallel across tasks)

```
Builder (worktree, branch task/T<nn>-slug)  ║  Test engineer writes specs from the acceptance criteria
        └─▶ lint + typecheck + unit tests green
              └─▶ Evidence runner (Haiku): e2e video + 4-variant screenshots (+ adb for Android)
                    └─▶ Visual reviewer (Sonnet) + Code reviewer (Opus) [+ Security auditor for Worker tasks]
                          └─▶ Builder fixes → evidence again (until no deviations)
                                └─▶ Orchestrator: rebase onto main, full suite, merge, push, lessons.md
```

### Waves (independent tasks run at the same time)

Pure `packages/core` logic and Worker endpoints are pulled forward into
early waves, because they depend only on the contracts. The UI tasks later
reuse them.

| Wave                | Runs in parallel                                      | Assignments                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Gate                       |
| ------------------- | ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| **W0**              | T1, then T2 alongside the contracts                   | Orchestrator (Opus · high) does T1 and the contracts; Chore agent (Haiku · low) does T2                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Clean install, lint, tests |
| **W1** (5 builders) | T3, T4, T5, T6, T22                                   | T3 Sonnet · high · T4 **Opus · xhigh** · T5 **Opus · xhigh** · T6 Sonnet · medium · T22 Sonnet · medium                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | **Checkpoint A**           |
| **W2** (5 builders) | T7, T8, T17, the **core batch**, the **Worker batch** | T7 Sonnet · medium · T8 Sonnet · high · T17 Sonnet · high (against a fixture walk). **Core batch:** Opus · high, pure logic and tests for progress (T12), off-route (T13), summary and new parks (T15), stats (T20), pace and units (T21). **Worker batch:** Sonnet · medium, for `/geocode` (postcodes.io for UK postcodes: the ORS key is refused by HeiGIT's geocoder), `/route-home`, `/reports` + migration, `/events` + migration, plus **ORS overshoot calibration** (request `target ÷ (1.025 + 0.54/km)`, measured live 2026-10-27), default `count` 8, the hourly per-install limit and the daily ORS budget (D1), and moving the tests to `vitest-pool-workers` | **Checkpoint B**           |
| **W3** (4 builders) | T9, T10, T19, T21-UI, then T11                        | T9 Sonnet · medium · T10 Opus · high · T19 Sonnet · medium (seeded walks) · T21-UI Sonnet · medium. T11 Sonnet · high starts when T9 and T10 merge                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | **Checkpoint C**           |
| **W4** (4 builders) | T12, T18, T20-UI, T23                                 | T12 Sonnet · high · T18 Opus · high (Kotlin plugin) · T20-UI Sonnet · medium · T23 Sonnet · high                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | —                          |
| **W5** (3 builders) | T13-UI, T14, T15                                      | T13-UI Sonnet · medium · T14 **Opus · xhigh** · T15 Sonnet · medium                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | **Checkpoint D**           |
| **W6** (3 builders) | T16-client, T24-client and Sentry, T25                | Sonnet · medium · Sonnet · medium · Sonnet · high                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | **Checkpoints E and F**    |
| **W7**              | T26                                                   | Performance engineer + accessibility specialist (Sonnet · high) audit; fixes split across 2–3 Sonnet · medium builders, one per feature area                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | **Checkpoint G**           |
| **W8**              | T27, T28, then T30–T33                                | T27 Sonnet · medium + `agent-protocols:release-engineer` (Sonnet · high) · T28 Orchestrator + founder; Haiku for docs. Audits in parallel during the closed test: T30 privacy/GDPR and T31 security (Opus · high), T32 SEO (Sonnet · medium), T33 spend guards (Opus · high)                                                                                                                                                                                                                                                                                                                                                                                               | **Checkpoint H**           |

Each wave also runs Evidence runners (Haiku), Visual reviewers (Sonnet) and
Code reviewers (Opus) for each task as it finishes, so a busy wave has about
**8–10 agents** live.

### Using the machine (M5 Max, high RAM)

- **Concurrency:** up to **6 builders** at once, each in its own git worktree
  (`../offlead-wt/T<nn>`). All worktrees share the pnpm store, so installs
  take seconds.
- **Ports per builder:** each worktree gets a slot N (1–6) from
  `tasks/agents.md`:
  - Vite on `5173+N`;
  - `wrangler dev` on `8787+N`;
  - the Playwright base URL follows the slot.
- **Tests:** Vitest uses its default threads. Playwright uses `--workers=4`
  per agent, with video and trace on.
- **Android:**
  - Two emulators can run at once: `Medium_Phone_API_37.0` and
    `A15_like_API35` (4 GB RAM, the closest match to the A15).
  - The A15 over USB is reserved for real-world tests, one agent at a time,
    with a lock file.
  - `gradle.properties` sets `org.gradle.jvmargs=-Xmx6g`,
    `org.gradle.parallel=true` and `org.gradle.caching=true`, with a shared
    build cache. At most 2 Gradle builds run at once.
- **Data pipeline:** T22 runs `osmium` and `tippecanoe` on the GB extract
  locally (2.3 GB) as well as in CI.

### Rules that keep parallel work safe

- **Contracts first.** The Orchestrator writes `api.ts` (Worker request and
  response types), the Dexie schema and the `geo`/`share` platform
  interfaces before W1 and W2. Builders code against them and don't change
  them; a change request goes to the Orchestrator.
- **File ownership.** A task only edits the files listed under "Files likely
  touched", plus its tests.
  - Shared files belong to the Orchestrator, who merges small additions to
    them: root `package.json`, `pnpm-lock.yaml`, `routes.tsx`, `strings.ts`,
    `tokens.css`, `schema.ts`, `wrangler.toml`.
  - Two builders never own the same file in the same wave.
- **Dependencies.** Packages named in SPEC §12 are pre-approved. Anything
  else is batched by the Orchestrator and sent to the founder for approval.
- **Merging.** Merges happen one at a time, in dependency order, each after
  a full-suite run on rebased `main`. CI must stay green on `main`.
- **Cost.** Token use grows with the number of agents, and reviewers add on
  top. The waves above are the default; the Orchestrator reduces them if a
  wave's tasks turn out to be blocked on each other.

### Local environment (set up 2026-10-27)

- **Node and pnpm:** Node 22.23 and pnpm 12.15 (corepack).
- **Java:** OpenJDK 21 from Homebrew. Always build Android with
  `JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home`,
  never Android Studio's Java 25.
- **Android SDK:** `~/Library/Android/sdk`, with platforms 36 and 37 and
  build-tools 36.0.0. `adb` is at `~/Library/Android/sdk/platform-tools/adb`
  (not on PATH).
- **Emulators:** `A15_like_API35` (Android 15, 4 GB RAM, 1080×2400) and
  `Medium_Phone_API_37.0`. Both boot headless with
  `emulator -avd <name> -no-window -no-audio`.
- **Tools:** ffmpeg 9, osmium 1.19, tippecanoe 2.79, pmtiles.
- **Repo:** `github.com/JrobT/offlead` (private). Commits use the GitHub
  no-reply email as the repo-local identity, so the founder's work email
  isn't published.
- **Agent limit:** the session's workflow size guideline is "medium" (under
  10 agents per workflow). The founder can raise it with "Dynamic workflow
  size" in `/config` from an interactive `claude` terminal if a wave needs
  more.

### When the founder is asked for things

| Before                       | Ask for                                                                        |
| ---------------------------- | ------------------------------------------------------------------------------ |
| W1 (T3 live calls, T4 spike) | openrouteservice API key in `apps/worker/.dev.vars`; the 5 London start points |
| T5 real walk                 | A15 plugged in with USB debugging                                              |
| T22 upload to R2             | `pnpm --filter @offlead/worker exec wrangler login`; R2 enabled                |
| T18                          | Meta App ID                                                                    |
| T24                          | Sentry DSN                                                                     |
| T27                          | Trademark check done; openrouteservice terms confirmed; domain decision        |
| T28                          | Closed testers' emails; Play listing assets                                    |

## Dependency graph

```
T1 Workspace & tooling ── T2 CI
   │
   ├── T3 Worker /loops proxy ──┐
   ├── T4 core scoring + spike ─┴─▶ CHECKPOINT A (go / no-go)
   └── T5 Android recording spike ─┘
                │
   T6 Tokens + UI kit ── T7 App shell + Dexie ── T8 Map component
                │                                   │
                └──────────────▶ CHECKPOINT B ◀──────┘
                                   │
   T9 Goal + start point ─▶ T10 Loop fetch/score hook ─▶ T11 Loop cards + map ─▶ CHECKPOINT C (J1)
                                   │
   T12 Walking (web) ─▶ T13 Off-route + way home ─▶ T14 Android walking ─▶ CHECKPOINT D (J2)
                                   │
   T15 Summary ─▶ T16 Off-lead reports
        └──────▶ T17 Share renderer ─▶ T18 Share delivery ─▶ CHECKPOINT E (J3)
                                   │
   T19 Walks tab ─▶ T20 Stats tab ;  T21 Settings ─▶ CHECKPOINT F (J4)
                                   │
   T22 Dog-data pipeline ─▶ T23 Pins + estimate in app      (T22 can start after CHECKPOINT B)
   T24 Counters + Sentry ;  T25 Teemo in Rive ;  T26 A11y + perf pass ─▶ CHECKPOINT G
                                   │
   T27 Prod deploys + landing/legal ─▶ T28 Play release ─▶ CHECKPOINT H (launch)
```

## Founder tasks (outside the code; they gate specific tasks)

| When              | Task                                                                                                   | Gates    |
| ----------------- | ------------------------------------------------------------------------------------------------------ | -------- |
| Before T3         | Create the openrouteservice account and API key; create the Cloudflare account; create the GitHub repo | T2, T3   |
| Before T5         | Enable developer mode and USB debugging on the Samsung A15                                             | T5, T14  |
| From Checkpoint B | Draw Teemo (AI concept art → clean vectors → Rive file with the agreed states)                         | T25      |
| By Checkpoint D   | Recruit **12+ closed testers** (Google accounts) so the 14-day test can start as soon as T28 begins    | T28      |
| Before T18        | Create a Meta developer app and note its Facebook App ID                                               | T18      |
| Before T27        | **UK IPO trademark search** for "Offlead"; **confirm openrouteservice's commercial-use terms**         | T27, T28 |
| Before T28        | Decide on a domain, or stay on `*.pages.dev`; set up the Play listing assets                           | T28      |

---

## Phase 0: Setup and spikes (fail fast)

### Task 1: Workspace and tooling

**Description:** Create the pnpm monorepo:

- `apps/web`, `apps/worker`, `packages/core` and `pipeline`, each with a
  placeholder entry point.
- TypeScript strict (TS 7; pin 6.x if a tool breaks).
- ESLint 10 (react-hooks, jsx-a11y) and Prettier 3.9.
- Vitest 5, with `packages/core/src/goal.ts` and its test from SPEC §14.
- Node 22 pinned via `.nvmrc` (installed locally; Capacitor 8 needs 22+);
  pnpm via corepack; root scripts matching SPEC §14.
- Playwright with `video: 'on'` and `trace: 'on'`, an evidence folder
  convention (`docs/evidence/`), and `docs/evidence/lessons.md`.

**Acceptance criteria:**

- [ ] `pnpm install`, `pnpm lint`, `pnpm typecheck` and `pnpm test` all
      succeed from a clean clone.
- [ ] `goalToDistance({kind:'time',minutes:40}).target === 2880` passes.
- [ ] `pnpm dev` serves a blank `apps/web` page; `pnpm dev:worker` answers
      `GET /health`.

**Verification:**

- [ ] `pnpm install && pnpm lint && pnpm typecheck && pnpm test`
- [ ] `pnpm dev` and `pnpm dev:worker` both start without errors

**Dependencies:** None
**Files likely touched:** `package.json`, `pnpm-workspace.yaml`,
`tsconfig.base.json`, `eslint.config.js`, `packages/core/src/goal.ts` (+ test)
**Estimated scope:** M (plus one-time config files)

### Task 2: CI on pull requests

**Description:** Add a GitHub Actions workflow that runs, on every PR:
`pnpm install --frozen-lockfile`, lint, `format:check`, typecheck, unit tests,
a secret scan and a dependency audit.

**Acceptance criteria:**

- [ ] A PR with a lint error fails CI; a clean PR passes.
- [ ] A committed fake secret (e.g. `ORS_KEY=...`) is flagged by the secret
      scan.

**Verification:**

- [ ] Open a test PR and confirm the checks are green.
- [ ] Push a deliberate lint error and confirm CI goes red.

**Dependencies:** T1
**Files likely touched:** `.github/workflows/ci.yml`
**Estimated scope:** S

### Task 3: Worker `POST /loops` proxy

**Description:** Build the Hono Worker endpoint `POST /loops`.

- Validate `{start: {lat, lng}, targetMeters}` with Zod.
- Fan out N (default 6, max 8) openrouteservice `round_trip` foot-walking
  requests with distinct seeds.
- Return the candidate geometries and distances.
- Cache results in the Cache API, keyed by the start rounded to about 100 m
  plus the target in 200 m buckets.
- The key comes from `wrangler secret`. Coordinates are never logged.
- CORS allows only the configured origins.

**Acceptance criteria:**

- [ ] A valid request returns ≥ 5 candidate loops for a London start.
- [ ] A repeat request within 24 h is served from cache (no upstream call).
- [ ] An invalid body returns 400. The ORS key never appears in responses
      or logs.

**Verification:**

- [ ] `pnpm --filter worker test` (vitest-pool-workers; ORS mocked from
      recorded fixtures)
- [ ] Manual: `curl` against `wrangler dev` with a real key returns loops

**Dependencies:** T1 (founder: ORS key, Cloudflare account)
**Files likely touched:** `apps/worker/src/index.ts`, `apps/worker/src/loops.ts`,
`apps/worker/src/ors.ts`, `apps/worker/test/loops.test.ts`, `apps/worker/wrangler.toml`
**Estimated scope:** M

### Task 4: Loop scoring in core, plus the quality spike

**Description:** Implement the pure scoring in `packages/core`:

- green share (the length of the line inside green polygons);
- an out-and-back penalty;
- a recent-walk overlap penalty;
- a ±10% window filter;
- the best-3 selection.

Polygons come from OpenFreeMap z14 vector tiles (`park` and `landcover`
layers), decoded by a small loader. Add `pipeline/spikes/loop-quality.ts`,
which:

- generates loops from 5 London addresses × 4 targets through the local
  Worker;
- scores them;
- writes GeoJSON plus a CSV summary.

**Acceptance criteria:**

- [ ] Unit tests cover the green share on fixture polygons, the out-and-back
      detection and the window filter.
- [ ] The spike produces 20 scored loop sets. At least 15 contain ≥ 3 loops
      within ±10%, and the median green share is reported.
- [ ] The founder walks 3 spike loops and rates each one ("would I choose
      this?").

**Verification:**

- [ ] `pnpm --filter core test`
- [ ] Run `pnpm tsx pipeline/spikes/loop-quality.ts`, then review the
      GeoJSON on geojson.io

**Dependencies:** T1, T3
**Files likely touched:** `packages/core/src/scoring.ts`, `packages/core/src/geometry.ts`,
`packages/core/src/scoring.test.ts`, `packages/core/src/tiles.ts`, `pipeline/spikes/loop-quality.ts`
**Estimated scope:** M

### Task 5: Android screen-off recording spike

**Description:** Make a minimal Capacitor 8 Android build of `apps/web` with
`@capacitor-community/background-geolocation`. The page has Start and Stop
buttons; it writes points to Dexie and shows the point count and distance.

- `foregroundServiceType="location"`, target API 36.
- Check that the merged manifest contains no `ACCESS_BACKGROUND_LOCATION`.

**Acceptance criteria:**

- [ ] A 40-minute walk on the A15 with the screen off produces a continuous
      track (no gap > 30 s), with distance within ±5% of the walked route.
- [ ] Battery use during the walk is ≤ 8%.
- [ ] The merged manifest has `FOREGROUND_SERVICE_LOCATION` and no
      `ACCESS_BACKGROUND_LOCATION`.

**Verification:**

- [ ] `pnpm android:sync && pnpm android:run`; do the real walk; export the
      track and compare it on a map
- [ ] Inspect `android/app/build/intermediates/merged_manifests/`
- [ ] Note any Samsung "sleeping apps" behaviour and the fix

**Dependencies:** T1 (founder: A15 in developer mode)
**Files likely touched:** `apps/web/capacitor.config.ts`, `apps/web/android/app/src/main/AndroidManifest.xml`,
`apps/web/src/spike/RecordSpike.tsx`, `apps/web/src/lib/platform/geo.ts`
**Estimated scope:** M

### ✅ Checkpoint A: go / no-go

- [ ] All tests pass and CI is green.
- [ ] **Loop quality is acceptable** (T4 criteria met, and the founder would
      choose 2 of the 3 walked loops). If not, try a GraphHopper self-host
      spike before continuing.
- [ ] **Screen-off recording works on the A15** (T5). If not, evaluate
      Transistorsoft (paid) or a native foreground-service plugin before
      continuing.
- [ ] Founder review: go / adjust / stop.

---

## Phase 1: App foundation

### Task 6: Design tokens, fonts and base UI components

**Description:**

- Write the DESIGN.md tokens into `styles/tokens.css` (Tailwind `@theme`,
  light and dark), self-hosted Nunito and Figtree WOFF2 files, and
  `MotionConfig reducedMotion="user"`.
- Build the first components: Button (primary / secondary / quiet), Chip,
  Segmented toggle, Badge.
- Add a dev-only `/dev/ui` page that shows every component state in both
  themes.

**Acceptance criteria:**

- [ ] Every DESIGN.md §6 state shows on `/dev/ui` (hover, focus,
      pressed, disabled, loading, selected) in light and dark.
- [ ] No raw hex colours in components (an ESLint rule or a grep check in
      CI).
- [ ] axe reports no violations on `/dev/ui`; the primary button press
      animation is off with reduced motion.

**Verification:**

- [ ] `pnpm test:e2e -- dev-ui.spec.ts` (axe, both colour schemes, reduced
      motion)
- [ ] Manual check at 375 px and at 200% text

**Dependencies:** T1
**Files likely touched:** `apps/web/src/styles/tokens.css`, `apps/web/src/ui/Button.tsx`,
`apps/web/src/ui/Chip.tsx`, `apps/web/src/ui/Segmented.tsx`, `apps/web/src/ui/Badge.tsx`
**Estimated scope:** M

### Task 7: App shell, navigation and local database

**Description:**

- React Router routes and the Walk / Walks / Stats tab bar (DESIGN.md tab
  states).
- A Settings icon, the `strings.ts` module and theme switching (system /
  light / dark).
- Dexie schema v1 (`walks`, `loops`, `favourites`, `parksSeen`,
  `settings`), with `navigator.storage.persist()`.
- A random `installId` generated on first run.

**Acceptance criteria:**

- [ ] The three tabs and Settings work, with the active tab styled per
      DESIGN.md; the back button behaves on Android.
- [ ] The Dexie schema matches SPEC §11 exactly; a unit test writes and
      reads a walk.
- [ ] The theme follows the system by default, and an override persists
      across reloads.

**Verification:**

- [ ] `pnpm test` (Dexie with fake-indexeddb)
- [ ] `pnpm test:e2e -- shell.spec.ts`

**Dependencies:** T6
**Files likely touched:** `apps/web/src/app/routes.tsx`, `apps/web/src/app/TabBar.tsx`,
`apps/web/src/lib/db/schema.ts`, `apps/web/src/strings.ts`, `apps/web/src/lib/settings.ts`
**Estimated scope:** M

### Task 8: Map component

**Description:** Build a lazy-loaded `<WalkMap>` component:

- MapLibre with forked OpenFreeMap light and dark styles using the DESIGN.md
  map tokens, with quiet labels and no POI icons.
- Always-visible attribution.
- A route layer (5 px line on a 9 px casing) with the draw animation
  (`line-gradient` + `line-progress`, 1.6 s, instant with reduced motion).
- A start marker and a fly-to helper.
- A fallback basemap URL setting (Protomaps on R2) for outages.

**Acceptance criteria:**

- [ ] The map renders in both themes, and the route contrast matches
      DESIGN.md (berry over park green).
- [ ] The route draws itself in about 1.6 s, or appears instantly with
      reduced motion.
- [ ] The map loads as a separate chunk, and the app shell stays ≤ 150 KB
      gzip.

**Verification:**

- [ ] `pnpm build` and check the bundle report (shell size)
- [ ] `pnpm test:e2e -- map.spec.ts` (screenshots in light and dark)
- [ ] Manual: pan on the A15 feels smooth (≥ 50 fps in Chrome DevTools
      remote)

**Dependencies:** T6
**Files likely touched:** `apps/web/src/lib/map/WalkMap.tsx`, `apps/web/src/lib/map/style-light.json`,
`apps/web/src/lib/map/style-dark.json`, `apps/web/src/lib/map/routeLayer.ts`
**Estimated scope:** M

### ✅ Checkpoint B: foundation

> 2026-10-27: the founder skipped the on-phone review; W3 runs straight to
> Checkpoint C. Phone review happens only once everything, fixes included,
> is pushed.

- [x] Tests pass, the build is clean, and the shell bundle is within budget.
- [x] `/dev/ui` and the map look right in both themes on the A15 (pan
      60 fps).
- [ ] Founder reviews the look against the moodboard (skipped by the
      founder). **Teemo art can start
      now.** T22 (the data pipeline) can start in parallel from here.

---

## Phase 2: Find a loop (J1)

### Task 9: Goal screen and start point

**Description:** Build the Walk home screen:

- A Teemo placeholder greeting; time chips (20 / 40 / 60 / custom); a
  Time / Steps toggle with step chips; the last goal preselected.
- The location explainer, then the system prompt.
- Postcode entry as the fallback, through a new Worker `GET /geocode`
  (openrouteservice geocoder, UK postcode validation).

**Acceptance criteria:**

- [ ] No form appears before choosing a goal. Choosing a chip with location
      granted moves on to loading loops (T10).
- [ ] Refusing location shows the postcode field, with DESIGN.md copy. An
      invalid postcode shows an inline error.
- [ ] The last goal persists across launches.

**Verification:**

- [ ] `pnpm test:e2e -- goal.spec.ts` (granted and denied geolocation)
- [ ] `pnpm --filter worker test -- geocode`

**Dependencies:** T7, T3
**Files likely touched:** `apps/web/src/features/walk/GoalScreen.tsx`, `apps/web/src/features/walk/StartPoint.tsx`,
`apps/worker/src/geocode.ts`, `apps/worker/test/geocode.test.ts`
**Estimated scope:** M

### Task 10: Loop fetching and scoring

**Description:** Write a `useLoops(goal, start)` hook that:

1. calls `/loops`;
2. loads the green polygons for the area;
3. scores the candidates with `packages/core`;
4. applies the variety penalty against the last 7 days of walks;
5. computes the off-lead estimate from park size and distance from roads;
6. auto-names each loop from the parks it passes.

It exposes the states loading / ready / partial (< 3) / none / offline /
busy (429) / error. Shuffle re-requests with new seeds and excludes loops
already shown. The chosen loops are saved to Dexie.

**Quality bar (decision 42, already in `pickBest`):**

- Mostly out-and-back or barely green loops are never shown.
- When fewer than 3 pass, the hook makes **a top-up request** with
  `excludeSeeds` set to every seed already received (two top-ups for walks of
  45 minutes or less, after GH-CAL), then shows what passed.
- `shortfall.reason` (`below_quality_bar`, `too_similar`, `too_few_in_window`,
  `none_in_window`) maps to the DESIGN.md copy.
- Zero loops is a first-class "none" state.

**Acceptance criteria:**

- [ ] It returns up to 3 loops within ±10% that pass the quality bar. A
      shortfall triggers one top-up (two up to 45 minutes); the partial and none
      states carry the reason and the matching DESIGN.md copy.
- [ ] Every state maps to the right DESIGN.md copy; a Worker 429 becomes
      "Busy morning".
- [ ] A loop walked in the last 7 days is ranked below an equal fresh loop
      (unit test).

**Verification:**

- [ ] `pnpm test` (core variety and estimate tests; hook tests with MSW)
- [ ] Manual: real loops from home in < 10 s on the A15

**Dependencies:** T4, T9
**Files likely touched:** `apps/web/src/features/loops/useLoops.ts`, `packages/core/src/offLead.ts`,
`packages/core/src/naming.ts`, `packages/core/src/variety.ts` (+ tests)
**Estimated scope:** M

### Task 11: Loop cards and map sync

**Description:** Build the route options screen:

- A bottom sheet with 3 swipeable loop cards (Embla), styled per DESIGN.md:
  stats, % green badge, off-lead badge with the "Estimate" label, and a pins
  summary (empty until T23).
- Swiping flies the map to that loop and draws it.
- Shuffle; "Start walk".
- Loading: Teemo sniffing. Empty, error and partial states.

**Acceptance criteria:**

- [ ] It takes 3 taps from opening the app to "Start walk" (chip, choose a
      card, start).
- [ ] Swiping a card flies the map in 600 ms and draws the route; with
      reduced motion the map jumps and the route appears instantly.
- [ ] Every state from T10 is reachable and passes axe.

**Verification:**

- [ ] `pnpm test:e2e -- j1-find-loop.spec.ts` (fixture loops, both themes,
      reduced motion, axe)
- [ ] Manual on the A15: p90 time to cards < 10 s over 10 tries

**Dependencies:** T8, T10
**Files likely touched:** `apps/web/src/features/loops/LoopOptions.tsx`, `apps/web/src/features/loops/LoopCard.tsx`,
`apps/web/src/ui/Sheet.tsx`, `apps/web/e2e/j1-find-loop.spec.ts`
**Estimated scope:** M

### ✅ Checkpoint C: J1 works end to end

- [x] A real goal on the A15 gives real loops, swiping works, and "Start
      walk" is reachable in 3 taps (2026-10-28; fixes C1–C10 found).
- [x] The J1 e2e test, unit tests, lint and typecheck pass.
- [ ] Founder review: are the loops "considered", not "nearest park"?

---

## Phase 3: Walk it (J2)

### Task 12: Walking screen (web recording)

**Description:** Build the walking screen:

- The map follows the user; the walked part of the loop fills; a progress
  bar; elapsed time and distance (Nunito tabular numbers); pause and end.
- Uses `navigator.geolocation.watchPosition` on the web, behind a platform
  `geo` interface.
- The track is persisted to Dexie at least every 10 s.
- Screen wake lock with a notice about the screen-on limit.
- Auto-end within about 30 m of the start after 50% progress; end confirms
  if under 50% is done.
- **Using the core walk logic (CORE-W2):**
  - **Persistence stores raw fixes only** (lat, lng, t, accuracy), never the
    filter's kept points. The live distance and map line come from a
    `TrackFilter` fed in memory; the summary re-filters the saved raw track.
    Kept points after `filter.stableLength` can still be removed by an
    excursion undo, so re-read `filter.points` after each fix.
  - Create `LoopProgress(loop, { start: home })`, where `home` is where the
    walk began. On every fix call `progress.update(position, walkedM)` with
    the filter's `currentPosition` and `distanceM`. Auto-end needs both 50%
    progress and 50% of the loop actually walked. A walker who goes round the other way
    gets `state.reversed` and a reversed `walkedLine()`.
  - Call `offRoute.update(fix, Date.now())`, so a backlog of fixes delivered
    when the screen comes on surfaces at most one event.
  - Pauses: call `filter.breakSegment()` on pause and on resume, and save the
    pause intervals in `Walk.pauses`.

**Acceptance criteria:**

- [ ] A simulated 40-minute walk (fixture GPS stream) records the expected
      distance within ±2%.
- [ ] Reloading mid-walk offers to resume, and loses ≤ 10 s of track.
- [ ] The weak GPS banner shows when accuracy > 50 m for 15 s.

**Verification:**

- [ ] `pnpm test` (core progress and distance tests)
- [ ] `pnpm test:e2e -- j2-walking.spec.ts` (mocked geolocation stream)

**Dependencies:** T11
**Files likely touched:** `apps/web/src/features/walking/WalkingScreen.tsx`, `apps/web/src/features/walking/useRecorder.ts`,
`apps/web/src/lib/platform/geo.ts`, `packages/core/src/progress.ts` (+ test)
**Estimated scope:** M

### Task 13: Off-route nudge and "Find a way home"

**Description:**

- Core `offRoute(track, loop)` detection: more than 40 m off for 10 s
  triggers a haptic (`@capacitor/haptics`, `navigator.vibrate` on the web)
  and a "Back this way" arrow.
- More than 60 s off offers "Find a way home from here". It calls a new
  Worker `POST /route-home` (openrouteservice directions back to the start)
  and swaps the target line, while recording continues.

**Acceptance criteria:**

- [ ] Unit tests cover the on-route, brief-wobble (no nudge) and sustained
      off-route cases.
- [ ] The way-home route replaces the remaining loop on the map; the walk
      summary still counts the whole recorded track.
- [ ] `/route-home` is validated, rate-limited and never logs coordinates.

**Verification:**

- [ ] `pnpm --filter core test -- offRoute`
- [ ] `pnpm --filter worker test -- route-home`
- [ ] `pnpm test:e2e -- j2-off-route.spec.ts`

**Dependencies:** T12
**Files likely touched:** `packages/core/src/offRoute.ts` (+ test), `apps/worker/src/routeHome.ts`,
`apps/web/src/features/walking/OffRouteNudge.tsx`
**Estimated scope:** M

### Task 14: Android walking integration

**Description:** Make the full walking flow production-ready on Android:

- **The journal lives inside the native location service (decision 43).**
  - Fork `@capacitor-community/background-geolocation` 1.3.1 into the app
    (or write a minimal foreground location service) so that **every fix is
    appended to the walk journal on a native thread** as it arrives.
  - The page only reads the journal on resume and listens to live fixes
    while visible.
  - Drop `useLegacyBridge`.
  - Recover _all_ journals on launch, clear each one after the Dexie commit,
    and delete orphans.
  - fsync the directory when a journal file is created.
  - See the "T14 design notes" in `docs/evidence/T05/README.md`.
- A persistent notification shows time and distance.
- Map tiles for the loop's bounding box are prefetched at start.
- After the app is killed, it recovers on relaunch ("Resume or save your
  walk?").
- Battery-saver detection and warning.
- Guidance for excluding the app from Samsung sleeping apps.

**Acceptance criteria:**

- [ ] A real 40-minute screen-off walk through the UI on the A15 meets the
      T5 thresholds (±5% distance, ≤ 8% battery).
- [ ] Airplane mode mid-walk keeps recording, and the map shows cached tiles.
- [ ] Force-stopping mid-walk and relaunching offers to resume, with ≤ 10 s
      of track lost.

**Verification:**

- [ ] The Android manual checklist (SPEC §15) on the A15
- [ ] `pnpm test` still green; the merged manifest has no
      `ACCESS_BACKGROUND_LOCATION`

**Dependencies:** T5, T12, T13
**Files likely touched:** `apps/web/src/lib/platform/geo.android.ts`, `apps/web/src/lib/map/prefetch.ts`,
`apps/web/src/features/walking/RecoveryPrompt.tsx`, `apps/web/android/app/src/main/AndroidManifest.xml`
**Estimated scope:** M

### ✅ Checkpoint D: J2 on a real walk

- [ ] Founder and Teemo walk a generated loop with the phone in a pocket;
      the track is complete.
- [ ] All tests pass.
- [ ] **Founder: the 12+ closed testers are recruited** (the 14-day clock
      starts at T28).

---

## Phase 4: Summary and share (J3)

### Task 15: Walk summary and favourites

**Description:** Build the summary screen:

- Stats count up over 600 ms: time, distance, estimated steps, % green,
  parks passed, new parks.
- `parksSeen` updates; the Teemo placeholder celebrates; canvas-confetti
  fires once.
- "Save" adds a favourite; walks under 5 minutes get "Save anyway?".
- Reduced motion: static values, no confetti.

**Acceptance criteria:**

- [ ] The summary values match the recorded walk (unit-tested stats).
- [ ] A park that has never been visited appears as "new" exactly once
      across walks.
- [ ] Saving adds the loop to favourites; the under-5-minute prompt works.

**Verification:**

- [ ] `pnpm test` (core summary and new-park tests)
- [ ] `pnpm test:e2e -- j3-summary.spec.ts` (both themes, reduced motion,
      axe)

**Dependencies:** T12
**Files likely touched:** `apps/web/src/features/summary/SummaryScreen.tsx`, `packages/core/src/summary.ts` (+ test),
`apps/web/src/lib/db/parksSeen.ts`
**Estimated scope:** M

### Task 16: Off-lead reports end to end

**Description:**

- D1 migration for `offlead_reports` and `park_scores`.
- Worker endpoints `POST /reports` (one per park per install per day; 20 a
  day per install hash + IP) and `GET /park-scores?bbox=`.
- On the summary: "Was off-lead OK in [park]?" (Yes / No / Not sure), with
  the thanks toast.
- The client uses the reports score only when a park has ≥ 3 reports; below
  that it keeps the estimate.

**Acceptance criteria:**

- [ ] A second report for the same park on the same day is rejected (409),
      and the client handles it silently.
- [ ] A park with 2 reports still shows "Estimate"; with 3 or more it shows
      "Walkers say".
- [ ] Stored rows contain no coordinates or raw install IDs.

**Verification:**

- [ ] `pnpm db:migrate` locally, then `pnpm --filter worker test -- reports`
- [ ] `pnpm test:e2e -- j3-report.spec.ts`

**Dependencies:** T15, T3
**Files likely touched:** `apps/worker/migrations/0001_reports.sql`, `apps/worker/src/reports.ts`,
`apps/worker/test/reports.test.ts`, `apps/web/src/features/summary/OffLeadQuestion.tsx`
**Estimated scope:** M

### Task 17: Share card renderer

**Description:** A Canvas 2D renderer at 1080×1920 for 3 layouts
(route-hero, stats-hero, Teemo-hero) × 2 styles:

- **Graphic:** pine background.
- **Photo:** the user's photo with a bottom gradient.
- A **sticker** variant: a transparent PNG.

It waits for fonts to load. The route is drawn as an abstract line only (no
street map), per DESIGN.md §8. The share composer screen lets the user swipe
between layouts and pick a photo.

**Acceptance criteria:**

- [ ] The renderer output matches golden images for all 6 combinations
      (with tolerance).
- [ ] The card never contains map tiles or coordinates.
- [ ] If photo access is refused, only the graphic style is offered.

**Verification:**

- [ ] `pnpm test:e2e share-render` (golden PNG comparison, desktop-light project; the unit tests are `pnpm test`)
- [ ] Manual: open each output at full size and check legibility

**Dependencies:** T15
**Files likely touched:** `apps/web/src/features/share/renderCard.ts`, `apps/web/src/features/share/ShareComposer.tsx`,
`apps/web/src/features/share/renderCard.test.ts`
**Estimated scope:** M

### Task 18: Share delivery

**Description:**

Instagram's direct "Share to Stories" intent is dropped (SPEC decision 49): a
Meta App ID could not be obtained. Sharing goes through the system share sheet,
which still lists Instagram, WhatsApp and the rest.

- **Android:** `@capacitor/share` opens the system share sheet with the full
  1080 x 1920 card PNG. A small `ShareFiles` plugin only writes the file the
  sheet reads and saves to Pictures/Offlead. No Instagram code, `<queries>`
  entry or Meta App ID in the build.
- **Web:** `navigator.share({files})`, otherwise download.
- One primary "Share" button, plus "Save image", on both platforms.

**Acceptance criteria:**

- [ ] On the A15, "Share" opens the Android share sheet with the story-sized
      PNG, and Instagram appears in it when installed.
- [ ] On the A15, "Save image" adds the PNG to Pictures/Offlead.
- [ ] On desktop Chrome, the image downloads; on Android Chrome, the Web
      Share sheet opens with the PNG.
- [ ] No "Share to Stories" label, Instagram intent, or Meta App ID remains
      in the app or the Android build.

**Verification:**

- [ ] Android manual checklist: Share and Save image on the A15
- [ ] `pnpm test:e2e -- j3-share.spec.ts` (web download and Web Share paths)

**Dependencies:** T17
**Files likely touched:** `apps/web/android/app/src/main/java/app/offlead/ShareFilesPlugin.java`,
`apps/web/src/lib/platform/share.*.ts`, `apps/web/src/features/share/ShareComposer.tsx`
**Estimated scope:** S

### ✅ Checkpoint E: J3 works end to end

- [ ] A real walk goes to the summary, then a report, then the system
      share sheet with the story card on the A15.
- [ ] All tests pass; the golden images have been reviewed by the founder.

---

## Phase 5: History, stats and settings (J4)

### Task 19: Walks tab and walk detail

**Description:**

- **Walks tab:** favourites pinned at the top, then history grouped by month
  in a virtualised list.
- **Empty state:** Teemo placeholder + "Your walks will live here." + "Find
  a walk".
- **Walk detail:** the recorded track on the map, stats, delete walk, and
  "Walk this loop again", which starts T12 with the saved geometry and no
  new generation.

**Acceptance criteria:**

- [ ] 500 seeded walks scroll at 60 fps on the A15.
- [ ] "Walk this loop again" starts a walk without calling `/loops`.
- [ ] Deleting a walk removes it from Dexie and from the stats.

**Verification:**

- [ ] `pnpm test:e2e -- j4-history.spec.ts` (with a seed script, axe)
- [ ] Manual scroll check on the A15

**Dependencies:** T15
**Files likely touched:** `apps/web/src/features/history/WalksScreen.tsx`, `apps/web/src/features/history/WalkDetail.tsx`,
`apps/web/src/lib/db/seed.ts`
**Estimated scope:** M

### Task 20: Stats tab

**Description:** Core aggregations by week, month and year (steps, distance,
time; totals and averages), with a neutral streak. The Stats screen has:

- a period switcher and stat tiles;
- an all-walks map (recorded tracks in `primary`);
- favourite spots (the top 5 parks);
- the new parks list;
- an empty state until the first walk.

**Acceptance criteria:**

- [ ] Unit tests cover the aggregations across month and year boundaries and
      British Summer Time changes.
- [ ] The streak copy is neutral ("12 days in a row"), with no warning about
      losing it.
- [ ] The tiles use tabular figures and pass axe at 200% text.

**Verification:**

- [ ] `pnpm --filter core test -- stats`
- [ ] `pnpm test:e2e -- j4-stats.spec.ts`

**Dependencies:** T19
**Files likely touched:** `packages/core/src/stats.ts` (+ test), `apps/web/src/features/stats/StatsScreen.tsx`,
`apps/web/src/features/stats/AllWalksMap.tsx`
**Estimated scope:** M

### Task 21: Settings and data controls

**Description:**

- Settings for units (km / mi, applied everywhere through one formatter),
  theme, and pace calibration (core: median pace of the last 10 walks, or
  manual).
- "Delete all data", with confirmation per DESIGN.md copy.
- Map credits, and links to the privacy and terms pages (the pages
  themselves come in T27).

**Acceptance criteria:**

- [ ] Switching to miles updates every distance in the app, including the
      share cards.
- [ ] Calibration changes the target distance for the same time goal
      (unit-tested).
- [ ] "Delete all data" empties IndexedDB; the app returns to first-run
      state.

**Verification:**

- [ ] `pnpm test` (core pace and units tests)
- [ ] `pnpm test:e2e -- settings.spec.ts`

**Dependencies:** T7, T15
**Files likely touched:** `apps/web/src/features/settings/SettingsScreen.tsx`, `packages/core/src/pace.ts` (+ test),
`apps/web/src/lib/format.ts`
**Estimated scope:** M

### ✅ Checkpoint F: all four journeys work

- [ ] J1–J4 e2e tests pass in both themes and with reduced motion.
- [ ] The founder has used the app on real walks for at least 3 days and
      noted issues.

---

## Phase 6: Data, telemetry and polish

### Task 22: Dog-data pipeline (GB)

**Description:** A weekly GitHub Action (and `pnpm pipeline:build -- --country
gb`) that:

1. downloads the Geofabrik PBF for each country in `countries.json`;
2. runs an osmium tag filter (water, dog bins, dog parks, `dog=*`,
   dog-friendly pubs, bins);
3. merges OS Open Greenspace for GB, with stable `park_id`s;
4. runs tippecanoe and builds `pins-gb.pmtiles` and `green-gb.pmtiles`;
5. uploads them to R2.

It fails if the feature count drops by more than 20% compared with the
previous build.

**Acceptance criteria:**

- [ ] The run produces both PMTiles files on R2, readable by range request.
- [ ] Feature counts for Greater London are in line with taginfo (e.g. about
      900 dog bins, about 560 water points).
- [ ] A simulated 30% drop fails the job.

**Verification:**

- [ ] `pnpm pipeline:build -- --country gb` locally, then `pmtiles show`
- [ ] Trigger the workflow manually and check the R2 objects

**Dependencies:** T1 (can start after Checkpoint B)
**Files likely touched:** `pipeline/countries.json`, `pipeline/build.ts`, `pipeline/filters.osmium.txt`,
`.github/workflows/dog-data.yml`
**Estimated scope:** M

### Task 23: Dog pins and off-lead estimate in the app

**Description:**

- Load the R2 PMTiles in the map: pins styled per DESIGN.md §7. **R2 is
  live on the founder's account:** the map reads PMTiles only through a
  cached path (Cloudflare's cache in front of the bucket, long
  `Cache-Control`, range requests cached), never straight from the bucket
  on every pan, and the R2 guards from T33 are in place before this ships.
  Development and tests use local PMTiles files, never the real bucket.
- Include pins within 50 m in scoring and on the cards.
- Add "dog park inside" to the off-lead estimate.
- Use GB green polygons, plus OS Greenspace, for the green share where
  available.
- Outside covered countries, show "Dog spots aren't mapped here yet. Loops
  still work."

**Acceptance criteria:**

- [ ] London loop cards show pin summaries, and pins render in both themes.
- [ ] For a start point in Paris, loops still render and the notice shows.
- [ ] Unit test: a dog park inside a park raises the off-lead estimate.

**Verification:**

- [ ] `pnpm test` (core estimate tests)
- [ ] `pnpm test:e2e -- pins.spec.ts`

**Dependencies:** T22, T11, T33's R2 guards (done early, before T23 merges)
**Files likely touched:** `apps/web/src/lib/map/pinsLayer.ts`, `packages/core/src/offLead.ts`,
`apps/web/src/features/loops/LoopCard.tsx`, `apps/web/src/features/loops/useLoops.ts`
**Estimated scope:** M

### Task 24: Anonymous counters and Sentry

**Description:**

- The Worker gets `POST /events` and a D1 `events_daily` table with
  approximate distinct installs.
- The client emitter covers the SPEC F15 events, with a weekly-salted
  install hash and batching.
- Sentry (`@sentry/react` + `@sentry/capacitor`) scrubs coordinates in
  `beforeSend`.
- A short `docs/metrics.md` gives the SQL for each success metric in
  SPEC §3.

**Acceptance criteria:**

- [ ] Every F15 event is recorded; stored rows contain no coordinates or raw
      IDs (test).
- [ ] A thrown test error reaches Sentry with lat/lng fields redacted.
- [ ] The metrics queries return values on seeded data.

**Verification:**

- [ ] `pnpm --filter worker test -- events`
- [ ] A manual Sentry test event from the A15

**Dependencies:** T16
**Files likely touched:** `apps/worker/src/events.ts`, `apps/worker/migrations/0002_events.sql`,
`apps/web/src/lib/analytics.ts`, `apps/web/src/lib/sentry.ts`, `docs/metrics.md`
**Estimated scope:** M

### Task 25: Teemo in Rive

**Description:** A `<Teemo state="..."/>` component wrapping
`@rive-app/react-canvas-lite`, lazy-loaded.

- **States:** idle, blink, wag, sniff, point, celebrate, sleepy, oops.
- Idle stops after 5 s.
- Static WebP poses for reduced motion, load failure or < 45 fps.
- Use the founder's `.riv` when ready; until then, a placeholder `.riv`
  and WebP poses.
- Placement per DESIGN.md §7: never on the walking screen.

**Acceptance criteria:**

- [ ] Every Teemo moment in J1–J4 uses the component with the right state.
- [ ] Reduced motion shows static poses; a failed Rive load falls back
      silently.
- [ ] The Rive chunk loads after first paint; the shell budget is unchanged.

**Verification:**

- [ ] `pnpm test:e2e -- teemo.spec.ts` (reduced motion, blocked Rive request)
- [ ] `pnpm build` bundle report

**Dependencies:** T15 (final art: founder)
**Files likely touched:** `apps/web/src/ui/Teemo.tsx`, `apps/web/src/assets/teemo/teemo.riv`,
`apps/web/src/assets/teemo/*.webp`
**Estimated scope:** S–M

### Task 26: Accessibility (everywhere) and performance pass

**Description:** WCAG 2.2 AA everywhere, not just the main journeys.

- **Everywhere means:** every app screen and state (loading, empty, error,
  offline, busy, recovery, summary, settings, dialogs, sheets, the map
  controls), the landing page, the privacy and terms pages, the share card's
  alt text, the Android notification and the permission prompts' lead-in
  screens; in both themes and at 200% text.
- Run axe on every screen and state. Check TalkBack on the A15 (each journey
  end to end, eyes closed), keyboard-only use on the web, focus order and
  visible focus, touch targets ≥ 44 px, reduced motion, colour contrast on
  the map overlays.
- Measure the SPEC §13 budgets on the A15 (cold start, loops p90, pan fps,
  battery).
- Add a CI bundle-size check (shell ≤ 150 KB gzip).
- Fix what fails.

**Acceptance criteria:**

- [ ] axe is clean on every screen and state, in both themes.
- [ ] J1–J4 are completed with TalkBack alone on the A15, and with the
      keyboard alone on the web; findings logged and fixed.
- [ ] Cold start < 2.5 s and loops p90 < 10 s on the A15, recorded in
      `docs/perf.md`.
- [ ] The CI bundle check fails a PR that pushes the shell over budget.

**Verification:**

- [ ] `pnpm test:e2e` (full suite) and the axe sweep
- [ ] `docs/accessibility.md`: the TalkBack and keyboard walkthroughs
- [ ] The measurements logged in `docs/perf.md`

**Dependencies:** T21, T23, T25 (and T27's landing and legal pages for those
pages)
**Files likely touched:** `.github/workflows/ci.yml`, `docs/perf.md`, `docs/accessibility.md`, plus fixes across `apps/web/src/features/*`
**Estimated scope:** M

### ✅ Checkpoint G: feature-complete

- [ ] Every SPEC §8 acceptance criterion is met (go through them one by one).
- [ ] All tests pass; budgets are met; Sentry is quiet across a week of the
      founder's walks.

---

## Phase 7: Launch

### Task 27: Production deploys, landing and legal pages

**Description:**

- CI deploys the Pages app and Worker to production on merge to `main`, with
  D1 migrations applied remotely.
- A preview environment for each PR.
- Rollback steps in `docs/runbook.md`.
- A static landing page (indexed, with title, description, OG image and
  sitemap).
- Privacy policy and terms pages, matching SPEC §13. App routes are
  `noindex`.

**Acceptance criteria:**

- [ ] Merging to `main` deploys both; a PR gets a working preview URL.
- [ ] `wrangler rollback` and a Pages rollback have been tried once and are
      documented.
- [ ] The privacy policy covers on-device location, anonymous reports and
      counters, and Sentry scrubbing.

**Verification:**

- [ ] Open a PR and check the preview; merge it and check production
- [ ] A Lighthouse SEO check on the landing page

**Dependencies:** T26 (founder: trademark check, ORS terms confirmed)
**Files likely touched:** `.github/workflows/deploy.yml`, `apps/web/public/landing/*`, `apps/web/src/legal/*`,
`docs/runbook.md`
**Estimated scope:** M

### Task 28: Play release and closed test

**Description:**

- Release signing, target API 36, version 1.0.0.
- Play Console: data safety form, Health apps declaration, foreground-service
  (location) declaration with a demo video under 30 s, and the
  precise-location declaration.
- Upload to the internal track, then the closed test with 12+ testers for 14
  days, then apply for production with a 20% staged rollout.

**Acceptance criteria:**

- [ ] The build is accepted on the internal track, with no policy warnings.
- [ ] The closed test runs 14 consecutive days with ≥ 12 opted-in testers,
      and their feedback is logged.
- [ ] Production access is granted, and the staged rollout starts at 20%.

**Verification:**

- [ ] Play Console status screens
- [ ] Testers complete J1–J3 on their own phones (feedback form)

**Dependencies:** T27 (founder: testers, listing assets, domain decision)
**Files likely touched:** `apps/web/android/app/build.gradle`, `docs/play-release.md`
**Estimated scope:** M (mostly Play Console work)

### Launch audits (T30–T33): before the production rollout

Run in parallel once T27 has the landing and legal pages on a preview. They can overlap T28's 14-day closed test;
**the production rollout waits for all four**. Each writes its report to
`docs/audits/<topic>.md` and fixes what it finds.

### Task 30: Privacy and GDPR audit

**Description:**

- **Data inventory** (`docs/audits/privacy.md`): every piece of data, where
  it lives, why, for how long, who can see it. Device: walks, loops,
  favourites, settings, journals. Worker: `installHash`, IPs in rate
  limiting, D1 reports and counters, logs (no coordinates). Third parties:
  Cloudflare, Sentry, openrouteservice/HeiGIT, GraphHopper host,
  OpenFreeMap, postcodes.io, Google Play.
- **UK GDPR** (and EU GDPR for any EU visitors to the web app):
  lawful basis for each processing; data minimisation; retention enforced in
  code (`retention.ts`) and matching the policy; the rights (access,
  erasure, objection) and how they work when almost everything is on the
  device ("Delete all data" in Settings; how to reach the founder for
  server-side data); processors and international transfers listed; no
  cookies or trackers without consent (landing page included); no
  coordinates or install ids in logs, Sentry or analytics; children not
  targeted.
- **Policies everywhere:** the privacy policy and terms, linked from Settings, the landing page, the Play listing and
  the first-run screen; Play's data safety form and the foreground-service
  and location declarations say exactly what the app does.
- Fix gaps; anything legal-judgement goes to the founder.

**Acceptance criteria:**

- [ ] The inventory matches the code (checked by reading the Worker, the
      Dexie schema, the Sentry config and the Android manifest).
- [ ] The policy, the data safety form and the in-app wording agree.
- [ ] A test asserts no coordinates or install ids reach logs or Sentry
      events.

**Dependencies:** T24 (Sentry, counters), T27 · **Agent:**
`agent-protocols:security-auditor` (Opus · high) with a privacy brief
**Estimated scope:** M

### Task 31: Security audit

**Description:**

- **Worker:** every endpoint's validation, auth-free abuse paths, CORS,
  security headers, error leaks, secrets only in Wrangler secrets, the
  request-id and `installHash` schemes, D1 queries parameterised.
- **Web:** Content-Security-Policy and other headers on Pages, no secrets in
  the bundle, dependency audit, third-party scripts (none expected).
- **Android:** exported components, WebView settings, cleartext only in
  debug, release signing, backups off, the journal files' permissions,
  ProGuard/R8, the merged manifest.
- **Repo and CI:** gitleaks over the whole history (and the pending history
  rewrite for the phone serial), least-privilege workflow permissions,
  pinned actions, supply-chain settings.
- Threat model in `docs/audits/security.md`; fix every high and medium.

**Acceptance criteria:**

- [ ] No open high or medium findings; lows logged with a decision.
- [ ] Security headers verified on the production URLs.
- [ ] `pnpm audit` and gitleaks clean.

**Dependencies:** T27 · **Agents:** `agent-protocols:security-auditor` and
`backend-design:security-reviewer` (Opus · high), in parallel, then a fixer
**Estimated scope:** M

### Task 32: SEO audit

**Description:**

- The landing page with a sitemap,
  `robots.txt`, titles, descriptions, OG and Twitter images, structured
  data (`SoftwareApplication` / `MobileApplication`), canonical URLs.
- App routes and dev pages are `noindex`; the legal pages are indexable.
- Lighthouse SEO and Core Web Vitals on mobile.
- Use the `seo-audit:technical-seo-code-audit` skill on the code and
  `seo-audit:seo-audit` on the preview.

**Acceptance criteria:**

- [ ] Lighthouse SEO ≥ 95 and good Core Web Vitals on the landing page.
- [ ] No app route is indexable; the sitemap lists exactly the public pages.

**Dependencies:** T27 · **Agent:** Sonnet · medium
**Estimated scope:** S

### Task 33: Rate limits and spend guards

**Description:** Make sure nothing can run up a bill, by accident or abuse.

- **Every paid or metered service** (R2, Workers, D1, Pages, the
  GraphHopper host, openrouteservice, Sentry, Play): look up its current
  free allowance and what happens past it (hard stop or billing), from the
  provider's docs at the time.
- **R2:** no public write path; reads only through the CDN cache or a
  Worker with caching, so repeated tile and PMTiles range requests don't
  count as new operations each time; per-IP rate limits on any Worker that
  reads R2; lifecycle rules so old weekly builds are deleted; a
  storage-size check in the weekly pipeline.
- **Workers and D1:** stay on plans that stop rather than bill where
  possible; per-IP and per-install limits on every endpoint (re-check
  `/loops`, `/route-home`, `/geocode`, `/reports`, `/events`); the ORS
  daily budget; a kill switch (an env var that turns routing or reports
  off) documented in `docs/runbook.md`.
- **Alerts:** billing and usage notifications in Cloudflare (and the
  GraphHopper host, Sentry quotas) at a low threshold, sent to the founder.
- **Abuse tests:** a script that hammers each endpoint and shows the limits
  hold and the bill can't move.

**Acceptance criteria:**

- [ ] `docs/audits/spend.md` lists every service, its allowance, its
      worst-case monthly cost under abuse, and the guard that caps it.
- [ ] The abuse script shows every endpoint refusing past its limit.
- [ ] Billing alerts are set up (founder confirms in each dashboard).

**Dependencies:** T27 (production resources exist) · **Agent:** Opus · high
(`agent-protocols:release-engineer`), founder for dashboards
**Estimated scope:** M

### ✅ Checkpoint H: launch

- [ ] The launch audits pass: accessibility (T26), privacy and GDPR (T30), security (T31), SEO (T32), rate limits and spend
      guards (T33).
- [ ] Web is live in production; Android production rollout has started.
- [ ] The success-metric queries work; the founder starts the 4-week habit
      measurement.

---

## Parallelisation

- **Must be sequential:** T1 → T3 → T4 (the API contract), Dexie schema
  (T7) before any feature that stores data, D1 migrations (T16 → T24).
- **Safe in parallel once Checkpoint B passes:** T22 (pipeline) alongside
  Phases 2–3; Teemo art (founder) at any time; T17 (renderer) alongside T16.
- **Coordinate first:** write the Worker API types in `packages/core/src/api.ts`
  as part of T3, so client and Worker share one contract.

## Risks and mitigations

| Risk                                                                            | Impact | Mitigation                                                                               |
| ------------------------------------------------------------------------------- | ------ | ---------------------------------------------------------------------------------------- |
| Loop quality too low (openrouteservice loops overshoot or go out and back)      | High   | Tested first in T4. If it fails, spike a self-hosted GraphHopper before building the UI. |
| Samsung kills screen-off recording                                              | High   | Tested first in T5. Fallbacks: sleeping-apps guidance, then a paid or native plugin.     |
| openrouteservice 40/min limit at the morning peak; commercial terms unconfirmed | Medium | Cache in T3; "Busy" state in T10; founder confirms terms before T27.                     |
| Name and trademark conflict                                                     | Medium | Founder checks the UK IPO register before T27.                                           |
| Teemo art late                                                                  | Low    | Placeholder from T9 onwards; T25 swaps the asset only.                                   |
| Play closed test delays launch by 14+ days                                      | Medium | Recruit testers by Checkpoint D; the web launches independently.                         |
| Instagram intent quirks (App ID extra key)                                      | Low    | T18 tries both keys; share-sheet fallback.                                               |

## Open questions (from SPEC §16)

1. One-year success goal: still to be set by the founder.
2. Should release 1 include a JSON/GPX walk export? It would be about an
   S-sized addition to T21.
3. When to buy a domain (needed by T28 for a stable privacy-policy URL).
