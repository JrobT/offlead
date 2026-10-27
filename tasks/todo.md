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

## Founder (outside the code). Prompted when needed

- [ ] openrouteservice key in `apps/worker/.dev.vars` and 5 London start
      points _(before W1: T3 live calls, T4 spike)_
- [ ] Samsung A15 plugged in with USB debugging _(T5 real walk)_
- [ ] `pnpm exec wrangler login` and R2 enabled _(T22 upload)_
- [ ] Draw Teemo and build the Rive file _(from Checkpoint B; needed by T25)_
- [ ] Recruit 12+ closed testers _(by Checkpoint D)_
- [ ] Meta App ID _(T18)_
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
- [ ] **Checkpoint A: go / no-go** on loop quality and screen-off recording

## Phase 1: App foundation

- [x] T6 Design tokens, fonts and base UI components · W1 · Sonnet · medium
- [ ] T7 App shell, navigation and local database · W2 · Sonnet · medium
- [ ] T8 Map component · W2 · Sonnet · high
- [ ] Core batch: progress, off-route, summary and new parks, stats, pace and units · W2 · Opus · high
- [ ] Worker batch: `/geocode`, `/route-home`, `/reports` + migration, `/events` + migration · W2 · Sonnet · medium
- [ ] **Checkpoint B: foundation reviewed** (Teemo art can start)

## Phase 2: Find a loop (J1)

- [ ] T9 Goal screen and start point · W3 · Sonnet · medium
- [ ] T10 Loop fetching and scoring · W3 · Opus · high
- [ ] T11 Loop cards and map sync · W3 · Sonnet · high
- [ ] **Checkpoint C: J1 works end to end on the A15**

## Phase 3: Walk it (J2)

- [ ] T12 Walking screen (web recording) · W4 · Sonnet · high
- [ ] T13 Off-route nudge and "Find a way home" (UI) · W5 · Sonnet · medium
- [ ] T14 Android walking integration · W5 · **Opus · xhigh**
- [ ] **Checkpoint D: real screen-off walk; testers recruited**

## Phase 4: Summary and share (J3)

- [ ] T15 Walk summary and favourites · W5 · Sonnet · medium
- [ ] T16 Off-lead reports (client) · W6 · Sonnet · medium
- [ ] T17 Share card renderer · W2 · Sonnet · high
- [ ] T18 Share delivery (Instagram sticker, share sheet, web) · W4 · Opus · high
- [ ] **Checkpoint E: walk → summary → report → Story**

## Phase 5: History, stats and settings (J4)

- [ ] T19 Walks tab and walk detail · W3 · Sonnet · medium
- [ ] T20 Stats tab (UI) · W4 · Sonnet · medium
- [ ] T21 Settings and data controls (UI) · W3 · Sonnet · medium
- [ ] **Checkpoint F: all four journeys work; 3 days of real use**

## Phase 6: Data, telemetry and polish

- [x] T22 Dog-data pipeline (GB) · W1 · Sonnet · medium
- [ ] T23 Dog pins and off-lead estimate in the app · W4 · Sonnet · high
- [ ] T24 Counters (client) and Sentry · W6 · Sonnet · medium
- [ ] T25 Teemo in Rive · W6 · Sonnet · high
- [ ] T26 Accessibility and performance pass · W7 · Sonnet · high auditors + Sonnet · medium fixers
- [ ] **Checkpoint G: feature-complete against SPEC §8**

## Phase 7: Launch

- [ ] T27 Production deploys, landing and legal pages · W8 · Sonnet · medium + release engineer (Sonnet · high)
- [ ] T28 Play release and closed test · W8 · Orchestrator + founder
- [ ] **Checkpoint H: launched**
