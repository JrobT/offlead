# Checkpoint A: go / no-go (2026-10-27)

## Status

- ✅ Decisions approved.
- ✅ Loop quality passed on live data after calibration.
- ✅ Recording passed on the emulator.
- ✅ APK installed on the founder's A15.
- ✅ **Real-phone screen-off recording passed** (A15, Android 16): 43 min
  with the phone in a pocket and the screen off, 3,002 fixes, longest gap
  **8.8 s** (bar ≤ 30 s).
- ✅ **Battery (estimated):** Android attributes about 6.75 mAh to Offlead
  since the last charge (3.88 mAh in its foreground service over 42 min),
  about 0.1% of 5,000 mAh. That under-counts the GPS chip; allowing for
  typical GNSS draw, it's about 0.5–1%, far under the 8% budget. A measured
  before/after reading is still recommended on a future walk.
- ⚠️ **Loop quality, by founder review:** the founder judged the generated
  home loops poor (roads, folding back, skipping park paths) and walked
  their own green circuit instead. Router spike and scoring upgrades are in
  progress; the verdict follows the side-by-side comparison.

**Question:** do the two make-or-break assumptions hold? (1) We can generate
green loops people would actually choose. (2) Android keeps recording with the
phone in a pocket. Answer them before building any app screens.

## What W1 delivered (all merged to `main`, CI green)

| Task                       | Result                                                                                                                                                                                           | Evidence             |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------- |
| T1 Workspace and contracts | pnpm monorepo, shared API, data and platform contracts                                                                                                                                           | `docs/evidence/T01/` |
| T2 CI                      | Lint, format, typecheck, unit, e2e (with video), gitleaks, audit on every PR                                                                                                                     | `docs/evidence/T02/` |
| T3 `/loops` Worker         | openrouteservice proxy (new `api.heigit.org` host). Per-seed cache, circuit breaker, rate limit, CORS + content-type guard, body limit, no coordinates in logs. 62 tests.                        | `docs/evidence/T03/` |
| T4 Loop scoring            | Green share (allowlist: parks, grass, wood, heath; not gardens, golf or heritage areas), out-and-back and variety penalties, near-duplicate filter, best 3. About 4 ms to score 8 loops locally. | `docs/evidence/T04/` |
| T5 Android screen-off test | Capacitor 8 + foreground service; native journal. Backups off.                                                                                                                                   | `docs/evidence/T05/` |
| T6 Design system           | Tokens (light and dark), Nunito + Figtree, Button, Chip, Segmented, Badge with every state; axe clean; shell 95 KB gzip                                                                          | `docs/evidence/T06/` |
| T22 Dog-data pipeline      | London: 559 water points, 1,059 dog bins, 84 dog parks, 66 dog pubs, 43k green polygons; OS Greenspace merged; drop guard; locked-down R2 publish                                                | `docs/evidence/T22/` |

**Quality:** 254 unit tests, 7 JVM tests and 56 e2e tests pass. Every branch
had an Opus code review, and all review must-fixes were made before merge.

## Assumption 1: loop quality, **passed on live data** (your walks pending)

**Live runs against real openrouteservice** (5 London parks × 20/40/60 min and
5,000 steps = 20 sets each):

| Run                          | Sets with ≥ 3 loops in ±10% | Sets showing 3 loops after the quality bar | Median pick green | Notes                                                                                          |
| ---------------------------- | --------------------------- | ------------------------------------------ | ----------------- | ---------------------------------------------------------------------------------------------- |
| Uncalibrated, 6 candidates   | 5 / 20 ❌                   | —                                          | 0.39              | ORS loops come back a median **1.21×** too long (1.40× for 20-min loops)                       |
| Calibrated, 6 candidates     | 15 / 20 ✅                  | 7 / 20                                     | 0.41              | Ask for `target ÷ (1.025 + 0.54/km)`; median length now 0.99–1.06×                             |
| **Calibrated, 8 candidates** | **18 / 20 ✅**              | **12 / 20**                                | **0.41**          | 2 sets show 2, 3 show 1, 3 show none. All the "none" sets are 20-min walks from a street start |

- **Verdict:** loops are green and well-shaped, and the scoring rejects street
  loops correctly (see renders). Length needed calibration, and that works.
- The renders are in `docs/evidence/CPA-live/`. Clapham 40 min,
  Hampstead 5,000 steps, Victoria Park 40 min (3 loops, all ±5%, 62% / 60% /
  43% green, 0% retraced), Greenwich 40 min and Wandsworth 60 min.
- **Follow-ups now scheduled** (W2 Worker batch / T10):
  - move the overshoot calibration into the Worker;
  - default to 8 candidates;
  - T10's one top-up request.

  Cost: 8 openrouteservice calls per uncached generation, so about 250 per
  day on the free plan before caching. Re-check this when usage grows.

- ⏳ **You walk 3 loops** and judge whether you'd choose them.

## Assumption 2: screen-off recording, **emulator passed; real phone pending**

| Check on `A15_like_API35` (Android 15)                                  | Limit  | Result     |
| ----------------------------------------------------------------------- | ------ | ---------- |
| Longest gap between GPS fixes, screen off 8.7 min with forced deep Doze | ≤ 30 s | **4.9 s**  |
| Recorded vs real distance                                               | ±5%    | **−0.53%** |
| Longest time a fix waits before reaching disk                           | ≤ 10 s | **7.9 s**  |
| Track lost when the app is killed mid-walk                              | ≤ 10 s | **0.8 s**  |
| Background-location permission                                          | absent | **absent** |

**Key finding:** Android freezes the web page 300 s after the screen goes
off. GPS still arrives, but the page's database stops saving (224 s with no
save). A small native file journal fixed it.

⏳ **Still needed:** your real 40-minute walk with the A15 in your pocket,
plus a battery reading. Steps: `docs/evidence/T05/real-walk-checklist.md`.

## Decisions (approved by the founder, 2026-10-27)

1. **Quality bar for loops.** When the only loops that fit the time are
   mostly out-and-back, or barely green (under 15%), should we hide them and
   show fewer loops with a short explanation, or always fill 3 slots?
   ✅ **Approved: hide them and show fewer.** Implemented in `pickBest`.
   Fixtures re-run: the median pick is 37% green (was 29%), but 4 of 20
   sets showed no loops and 8 showed only 1–2. So T10 now requires one top-up
   request and a designed "no good loops" state. Evidence:
   `docs/evidence/CPA-quality-bar/`.
2. **Recording design for T14.** Move the journal _inside_ the native location
   service, so a frozen or dead web page can never lose points. That means
   forking the small background-geolocation plugin (v1.3.1) into the app.
   ✅ **Approved.** Written into T14.
3. **`proj4`** (converts Ordnance Survey coordinates in the weekly data
   build; never shipped in the app). The reviewer confirmed it's
   justified. ✅ **Approved.**

## Follow-ups already scheduled (no action from you)

- **W2 Worker batch:**
  - hourly rate limit per install and the global daily openrouteservice
    budget (D1);
  - move the Worker tests to Cloudflare's test pool;
  - check whether the Cache API works on `*.workers.dev`.
- **When you connect Cloudflare (needed by T23):**
  - the first full-UK pipeline run and publish;
  - versioned data files.
- **T10 and T11:** draw a short connector from your exact position to the
  loop start (loops start up to about 65 m away, so cache entries can be
  shared).
- **Supply chain:** pnpm now refuses any package version younger than 3 days.
  All pins were re-checked and the exceptions removed.
