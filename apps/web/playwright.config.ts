import { defineConfig, devices } from '@playwright/test';
import { realMotion, returnVisit } from './e2e/storage';

const port = Number(process.env.PORT ?? 5173);
const baseURL = `http://localhost:${port}`;
const brandURL = 'http://localhost:5174';

// On GitHub's runner (CI=true) the suite is CPU-bound: a private repo gets 2 vCPUs, the
// WebGL map renders in software (SwiftShader, no GPU), and loading the map once costs
// seconds of CPU. The settings under `ci` below follow from that; the measurements are in
// docs/evidence/CI-E2E/README.md.
const ci = Boolean(process.env.CI);
const evidence = Boolean(process.env.EVIDENCE_TASK);

// Every test starts as a return visit (the intro, SPEC J1 step 1, T34, has been seen; first-run
// tests use `firstVisit`) with the app's fast motion on (src/app/e2eMotion.ts, DESIGN.md §5 "Fast
// motion, for e2e"): screens cut instead of running a View Transition, and every animation, the
// map's route draw and flights included, ends at once on its end state. Software-rendered frames
// of motion were most of the CPU of specs that never look at motion (docs/evidence/E1). Specs and
// tests about motion itself use `realMotion` (e2e/storage.ts; the list is in DESIGN.md §5), and so
// does the whole reduced-motion project below.

/** A project's specs by file name, whole names only (`motion` must not match `m789-motion`). */
const specs = (...names: string[]) => new RegExp(`(^|/)(${names.join('|')})\\.spec\\.ts$`);

export default defineConfig({
  testDir: 'e2e',
  // Four workers share the runner's two cores, so every test ran 5-10x slower than on a
  // laptop and Playwright's own round trips arrived late. One worker per core.
  workers: ci ? 2 : 4,
  retries: ci ? 2 : 0,
  // A software-rendered map page on a 2-vCPU runner took 21-24 s just to load and draw in
  // the 30 s default; tests with a few more steps (a theme toggle, four page loads under
  // axe) ran out of time. On a laptop the same tests take 2-4 s.
  timeout: ci ? 60_000 : 30_000,
  expect: { timeout: ci ? 15_000 : 5_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  // Recording costs CPU on every test (a VP8 encode per page, a screencast frame per paint),
  // so CI keeps it for failures. Locally everything is kept: evidence runs (EVIDENCE_TASK)
  // turn the videos into GIFs and the screenshots into the evidence folders.
  use: ci
    ? {
        baseURL,
        storageState: returnVisit,
        video: 'retain-on-failure',
        trace: 'retain-on-failure',
        screenshot: 'only-on-failure',
      }
    : { baseURL, storageState: returnVisit, video: 'on', trace: 'on', screenshot: 'on' },
  // Every spec runs once on mobile-light. The other projects repeat only the specs where
  // their difference shows (552 tests across all four no longer fit CI's 30-minute job, nor
  // did 407 on 2026-10-29): dark for the goal, summary and gallery screens with axe, reduced
  // motion only for the tests about motion, desktop for the wide layout.
  projects: [
    { name: 'mobile-light', use: { ...devices['Pixel 7'], colorScheme: 'light' } },
    {
      name: 'mobile-dark',
      // motion.spec only for the evidence pictures (M0): motion does not change with the theme.
      testMatch: specs(
        'dev-ui',
        'goal',
        'j3-summary',
        'onboarding',
        'unlock-a11y',
        ...(evidence ? ['motion', 'unlock-evidence'] : []),
      ),
      use: { ...devices['Pixel 7'], colorScheme: 'dark' },
    },
    {
      name: 'mobile-reduced-motion',
      testMatch: specs(
        'dev-ui',
        'j1-find-loop',
        'j2-off-route',
        'j3-summary',
        'motion',
        'm789-motion',
        ...(evidence ? ['unlock-evidence'] : []),
      ),
      // Only the tests whose behaviour changes under reduced motion, with the app's real motion:
      // they check what reduced motion does to it.
      grep: evidence ? /reduced motion|confetti|paywall/i : /reduced motion|confetti/i,
      use: {
        ...devices['Pixel 7'],
        contextOptions: { reducedMotion: 'reduce' },
        storageState: realMotion,
      },
    },
    {
      name: 'desktop-light',
      testMatch: specs('shell', 'j1-find-loop', 'share-render'),
      use: { ...devices['Desktop Chrome'], colorScheme: 'light' },
    },
  ],
  webServer: [
    {
      command: `pnpm dev --port ${port}`,
      // No Worker runs under e2e: usage counters would only fail to send.
      env: { VITE_TELEMETRY: 'off' },
      url: baseURL,
      reuseExistingServer: true,
    },
    {
      // The brand site (offlead.uk), built and served as it ships: brand-site.spec.ts.
      command: 'pnpm build:site && pnpm preview:site',
      url: brandURL,
      reuseExistingServer: true,
    },
  ],
});
