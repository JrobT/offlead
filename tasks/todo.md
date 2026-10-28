# Offlead release 1: To-do

Details, acceptance criteria and verification for each task are in
[`plan.md`](plan.md). Tick a task only when its **verification and evidence**
pass (screenshots or video in `docs/evidence/T<nn>/`, reviewed, lessons
logged).

The tag on each task is **wave · builder model · effort**. Every task also
gets a Haiku evidence runner, a Sonnet visual reviewer (for UI tasks) and an
Opus code reviewer (plus an Opus security auditor for Worker tasks).

## Done

- [x] T00 Toolchain installed and evidence workflow checked (emulator
      screenshot and recording)
- [x] Private repo `JrobT/offlead` created; spec, design and plan pushed
- [x] W0 + W1 merged with reviews (T1, T2, T3, T4, T5, T6, T22); CI green
- [x] Checkpoint A decisions approved (quality bar, T14 native journal,
      `proj4`) and implemented or planned
- [x] Live loop-quality runs (calibration found and fixed: 18/20 in window)
- [x] Founder's home loops generated (3 × 40 min); GPX on the phone
- [x] Debug APK installed on the founder's A15 (SM-A156B, Android 16)

## Founder (outside the code). Prompted when needed

- [x] openrouteservice key in `apps/worker/.dev.vars` (HeiGIT); 5 London
      parks used as start points
- [x] Samsung A15 connected over USB (Auto Blocker off, developer mode reset)
- [ ] **Walk the 3 home loops** (Organic Maps for the GPX + the Offlead app
      recording) and say which you'd choose _(Checkpoint A)_
- [ ] **40-minute screen-off walk** on the A15, battery above 60% at the
      start _(Checkpoint A)_
- [ ] Turn Samsung Auto Blocker back on after testing
- [ ] Choose GraphHopper hosting: Oracle Always Free vs a small paid VPS _(before T3b deploy)_
- [x] `pnpm --filter @offlead/worker exec wrangler login` _(done 2026-10-28)_
- [x] R2 enabled in the Cloudflare dashboard _(2026-10-28; publishing stays off until T33's guards and your OK)_
- [ ] **Google Play developer account** (identity checks take days; then a 14-day closed test) _(T28)_
- [x] Approve the history rewrite removing the phone serial from commit `5fb621e` _(done 2026-10-28)_
- [x] ~~Approve the CI change~~: not needed; the e2e suite was trimmed to fit (2026-10-28)
- [x] Review the home loops for Checkpoint C (C8) _(2026-10-28: fine; ranking matched; small-detour fix carried in the plan, to do with other core work)_
- [x] ~~Draw Teemo and build the Rive file~~ Claude drew Teemo in SVG (decision 50)
- [ ] Recruit 12+ closed testers _(by Checkpoint D)_
- [x] ~~Meta App ID~~ dropped: sharing uses the system share sheet (decision 49)
- [ ] Sentry DSN _(T24)_
- [ ] UK IPO trademark search; confirm openrouteservice's commercial terms;
      domain decision _(before T27)_
- [ ] Play listing assets and testers' emails _(T28)_
- [ ] Open questions: the one-year goal; a walk export in release 1?

## Phase 0: Setup and spikes

- [x] T1 Workspace and tooling, plus the shared contracts · W0 · Opus · high (Orchestrator)
- [x] T2 CI on pull requests · W0 · Haiku · low
- [x] T3 Worker `POST /loops` proxy · W1 · Sonnet · high
- [x] T4 Loop scoring in core, plus the quality spike · W1 · **Opus · xhigh**
- [x] T5 Android screen-off recording spike · W1 · **Opus · xhigh**
- [ ] **Checkpoint A: go / no-go**: loop quality passed live; recording passed on the emulator; founder walks pending

- [x] **GraphHopper tuning** towards the founder's own route (Opus · xhigh)
- [ ] **T3b GraphHopper service:** packaging, weekly UK graph, private endpoint, ORS fallback (W2) _(packaging, weekly build, private endpoint done 2026-10-28; waits on the host choice)_

## Phase 1: App foundation

- [x] T6 Design tokens, fonts and base UI components · W1 · Sonnet · medium
- [x] T7 App shell, navigation and local database · W2 · Sonnet · medium
- [x] T8 Map component · W2 · Sonnet · high
- [x] Core batch: progress, off-route, summary and new parks, stats, pace and units · W2 · Opus · high
- [x] Worker batch: `/geocode`, `/route-home`, `/reports` + migration, `/events` + migration · W2 · Sonnet · medium
- [x] **Checkpoint B: foundation reviewed** _(phone checks passed; founder skipped the look review)_ (Teemo art can start)

## Phase 2: Find a loop (J1)

- [x] T9 Goal screen and start point · W3 · Sonnet · medium
- [x] T10 Loop fetching and scoring · W3 · Opus · high
- [x] T11 Loop cards and map sync · W3 · Sonnet · high
- [x] **Checkpoint C: J1 works end to end on the A15** _(2026-10-28: works; fixes merged; loops reviewed)_
- [x] **Fix wave W3.5:** _(merged 2026-10-28; C6 partly, C8 waits)_ C1–C4 (sheet, card, framing, credits, re-centre) · C5, C9, C10 (location off, insets, heading) · C6, C7 (short loops at home, rate limit) · C8 after the founder's review

## Phase 3: Walk it (J2)

- [x] T12 Walking screen (web recording) · W4 · Sonnet · high
- [x] T13 Off-route nudge and "Find a way home" (UI) · W5 · Sonnet · medium
- [x] T14 Android walking integration · W5 · **Opus · xhigh**
- [ ] **Checkpoint D: real screen-off walk; testers recruited**

## Phase 4: Summary and share (J3)

- [x] T15 Walk summary and favourites · W5 · Sonnet · medium
- [x] T16 Off-lead reports (client) · W6 · Sonnet · medium _(2026-10-28)_
- [x] T17 Share card renderer · W2 · Sonnet · high
- [ ] T18 Share delivery (system share sheet, web) · W4 · Opus · high _(Instagram direct path dropped, SPEC decision 49; needs the A15 check)_
- [ ] **Checkpoint E: walk → summary → report → Story**

## Phase 5: History, stats and settings (J4)

- [x] T19 Walks tab and walk detail · W3 · Sonnet · medium _(2026-10-28)_
- [x] T20 Stats tab (UI) · W4 · Sonnet · medium _(2026-10-28)_
- [x] T21 Settings and data controls (UI) · W3 · Sonnet · medium _(2026-10-28)_
- [ ] **Checkpoint F: all four journeys work; 3 days of real use**

## Phase 6: Data, telemetry and polish

- [x] T22 Dog-data pipeline (GB) · W1 · Sonnet · medium
- [x] T23 Dog pins and off-lead estimate in the app · W4 · Sonnet · high _(2026-10-28; pins off until R2 data is published)_
- [ ] T24 Counters (client) and Sentry · W6 · Sonnet · medium _(built 2026-10-28; Sentry off until a DSN)_
- [x] T25 Teemo in SVG + Motion (no Rive) · W6 _(2026-10-28)_
- [ ] T26 Accessibility (everywhere) and performance pass · W7 · Sonnet · high auditors + Sonnet · medium fixers _(audit + fixes 2026-10-28; TalkBack on the A15, perf and bundle check open)_
- [ ] **Checkpoint G: feature-complete against SPEC §8**

## Phase 7: Launch

- [ ] T27 Production deploys, landing and legal pages · W8 · Sonnet · medium + release engineer (Sonnet · high) _(pages built and deployed to offlead.pages.dev 2026-10-28; CI deploy and a real domain later; legal drafts have [FOUNDER] gaps)_
- [ ] T28 Play release and closed test · W8 · Orchestrator + founder
- [ ] T30 Privacy and GDPR audit · W8 · Opus · high _(inventory + fixes 2026-10-28; legal items need you; migrations 0005–0007 applied)_
- [ ] T31 Security audit · W8 · Opus · high _(2026-10-28; no open high/medium; CI hardening recommended)_
- [x] T32 SEO audit · W8 · Sonnet · medium _(2026-10-28; Lighthouse 100s; domain items open)_
- [ ] T33 Rate limits and spend guards (R2, Workers, D1, ORS, Sentry, GraphHopper host) · W8 · Opus · high _(2026-10-28; caps, budgets, kill switches, abuse script; dashboard steps for you)_
- [ ] Weekly parks refresh in the dog-data GitHub Action (low priority; needs a D1-scoped token secret)
- [ ] **Checkpoint H: launched** _(after T26, T30–T33 pass)_
