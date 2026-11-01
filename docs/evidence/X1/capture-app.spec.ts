// X0 capture: every app screen and state at 375 px, light and dark, plus 200% text and the
// Unlock locks and paywall. Evidence only (docs/evidence/X1/app/); nothing in the app changes.
//
// This file lives with the evidence, not in e2e/ (X0 is read-only on source). To run it, copy it
// to apps/web/e2e/x1-capture.spec.ts (untracked; the imports below are written for that place),
// start the dev server and run:
//
//   MAP_LIVE=1 PORT=5190 pnpm --filter @offlead/web exec playwright test x1-capture \
//     --project=mobile-light --workers=1
//
// then delete the copy. London fixture data only (Clapham Common): no personal location.
import { decodePolyline, type Line } from '@offlead/core';
import { expect, test, type Page } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { syntheticWalk } from '../../../packages/core/src/syntheticWalk';
import { LOOPS_PATH } from '../src/features/loops/contract';
import { LONDON_START, makeLoops } from '../src/features/loops/fixtures';
import { buildLoopLink } from '../src/features/share/loopLink';
import { fixtureFinished, fixtureLoop } from '../src/features/summary/fixtures';
import { summaryPath, WALKING_PATH } from '../src/features/walking/paths';
import { walkDetailPath } from '../src/features/history/paths';
import { strings } from '../src/strings';
import { installFakeGeolocation, type Fix } from './geo-support';
import { stubBasemap } from './map-support';
import { firstVisit } from './storage';

const outDir = path.resolve(import.meta.dirname, '../../../docs/evidence/X1/app');
const only = process.env.X1_ONLY ? new RegExp(process.env.X1_ONLY) : null;

test.use({
  viewport: { width: 375, height: 812 },
  deviceScaleFactor: 2,
  geolocation: { latitude: LONDON_START.lat, longitude: LONDON_START.lng },
  permissions: ['geolocation'],
});
test.setTimeout(120_000);

const THEMES = ['light', 'dark'] as const;
type Theme = (typeof THEMES)[number];

// -- helpers -------------------------------------------------------------------------

const DAY = 86_400_000;

function walkHistory() {
  const day0 = new Date().setHours(0, 0, 0, 0);
  const spec: [string, number, number, boolean][] = [
    ['x0-1', 41, 0, true],
    ['x0-2', 28, 1, true],
    ['x0-3', 52, 3, true],
    ['x0-4', 35, 4, true],
    ['x0-5', 22, 6, false],
    ['x0-6', 47, 9, true],
    ['x0-7', 33, 12, true],
    ['x0-8', 38, 35, true],
  ];
  return spec.map(([id, minutes, daysAgo, onLoop], i) => {
    const distanceM = Math.round(minutes * 68 + (i % 3) * 120);
    return {
      ...fixtureFinished(id, {
        durationSec: minutes * 60,
        startT: day0 - daysAgo * DAY + (7 + (i % 4) * 3) * 3_600_000,
        ...(onLoop ? {} : { loopId: null }),
      }),
      distanceM,
      stepsEst: Math.round(distanceM * 1.35),
    };
  });
}

async function seed(page: Page, walks: unknown[]) {
  await page.goto('/');
  await page.evaluate(
    async ({ walks, loop }) => {
      for (let i = 0; i < 100; i++) {
        if ((await indexedDB.databases()).some((d) => d.name === 'offlead')) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('offlead');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const h = open.result;
          const tx = h.transaction(['walks', 'loops', 'favourites', 'parksSeen'], 'readwrite');
          for (const s of ['walks', 'favourites', 'parksSeen']) tx.objectStore(s).clear();
          tx.objectStore('loops').put(loop);
          for (const w of walks) tx.objectStore('walks').put(w);
          tx.oncomplete = () => {
            h.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      });
    },
    { walks, loop: fixtureLoop },
  );
}

async function settle(page: Page, ms = 400) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => !document.documentElement.hasAttribute('data-nav'));
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await page.waitForTimeout(ms);
}

async function shot(page: Page, name: string, theme: Theme, opts: { full?: boolean } = {}) {
  await settle(page);
  await mkdir(outDir, { recursive: true });
  const body = await page.screenshot({ fullPage: opts.full ?? false });
  await writeFile(path.join(outDir, `${name}--${theme}.png`), body);
}

const scale = (page: Page, pct: number) =>
  page.addStyleTag({ content: `html { font-size: ${pct}% !important; }` });

/** Each case runs in light and dark, locked (the free app) unless it says otherwise. */
function cases(
  name: string,
  run: (page: Page, theme: Theme) => Promise<void>,
  opts: { locked?: boolean; themes?: readonly Theme[]; first?: boolean } = {},
) {
  for (const theme of opts.themes ?? THEMES) {
    test(`${name} (${theme})`, async ({ page, context }) => {
      test.skip(only !== null && !only.test(name), 'X1_ONLY');
      await stubBasemap(page);
      await page.emulateMedia({ colorScheme: theme });
      if (opts.first) {
        await context.addInitScript(() => localStorage.removeItem('offlead.introSeen'));
      }
      if (opts.locked ?? true) {
        await context.addInitScript(() => localStorage.setItem('offlead.billing.fake', 'locked'));
      }
      await run(page, theme);
    });
  }
}

const loopsScreen = (page: Page) => page.getByTestId('loop-options');
const map = (page: Page) => page.getByTestId('walk-map');

async function openLoops(page: Page, state = 'ready') {
  await page.goto(`/?state=${state}`);
  await page.getByRole('radio', { name: strings.goal.minutes(40), exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${LOOPS_PATH}$`));
}

async function loopsReady(page: Page) {
  await expect(loopsScreen(page)).toHaveAttribute('data-loops-state', /ready|partial/);
  await expect(page.getByTestId('loop-card').first()).toBeVisible();
  await expect(map(page)).toHaveAttribute('data-map-loaded', 'true');
  await expect(map(page)).toHaveAttribute('data-route-state', 'drawn');
  await expect(loopsScreen(page)).toHaveAttribute('data-map-idle', 'true');
  await expect(page.getByTestId('sheet')).toHaveAttribute('data-settled', 'true');
}

// -- first run and home --------------------------------------------------------------

cases(
  '01-intro',
  async (page, theme) => {
    await page.goto('/');
    await expect(page.getByTestId('intro-step')).toBeVisible();
    await shot(page, '01-intro-step1', theme);
    const next = page.getByRole('button').filter({ hasText: /next|continue|got it/i }).first();
    for (const n of [2, 3]) {
      if (!(await next.isVisible().catch(() => false))) break;
      await next.click();
      await shot(page, `01-intro-step${n}`, theme);
    }
  },
  { first: true },
);

cases('02-home', async (page, theme) => {
  await seed(page, []);
  await page.goto('/?state=ready');
  await expect(
    page.getByRole('radio', { name: strings.goal.minutes(40), exact: true }),
  ).toBeVisible();
  await shot(page, '02-home-empty', theme, { full: true });
});

cases(
  '02-home-unlocked',
  async (page, theme) => {
    await seed(page, walkHistory());
    await page.goto('/?state=ready');
    await expect(
      page.getByRole('radio', { name: strings.goal.minutes(40), exact: true }),
    ).toBeVisible();
    await shot(page, '02-home-with-history-unlocked', theme, { full: true });
  },
  { locked: false },
);

cases('02-home-200', async (page, theme) => {
  await page.goto('/?state=ready');
  await scale(page, 200);
  await shot(page, '02-home-200pct', theme, { full: true });
});

// -- loops: every forced state ---------------------------------------------------------

for (const state of ['loading', 'partial', 'partial-one', 'none', 'offline', 'busy', 'error']) {
  cases(`03-loops-${state}`, async (page, theme) => {
    await openLoops(page, state);
    await expect(loopsScreen(page)).toBeVisible();
    await page.waitForTimeout(state === 'loading' ? 300 : 1500);
    await shot(page, `03-loops-${state}`, theme);
  });
}

cases('03-loops-ready', async (page, theme) => {
  await openLoops(page);
  await loopsReady(page);
  await shot(page, '03-loops-ready-locked', theme);
});

cases(
  '03-loops-ready-unlocked',
  async (page, theme) => {
    await openLoops(page);
    await loopsReady(page);
    await shot(page, '03-loops-ready-unlocked', theme);
  },
  { locked: false },
);

cases('03-loops-second-card', async (page, theme) => {
  await openLoops(page);
  await loopsReady(page);
  const box = await page.getByTestId('loop-carousel').boundingBox();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.wheel(box!.width * 0.75, 0);
  await expect(loopsScreen(page)).toHaveAttribute('data-selected-index', '1');
  await page.waitForTimeout(1200);
  await shot(page, '03-loops-second-card', theme);
});

cases('03-loops-200', async (page, theme) => {
  await openLoops(page);
  await scale(page, 200);
  await loopsReady(page).catch(() => undefined);
  await shot(page, '03-loops-ready-200pct', theme);
});

// -- the walk ---------------------------------------------------------------------------

const T0 = Date.UTC(2026, 9, 28, 9, 0, 0);
const loop = makeLoops({
  goal: { kind: 'time', minutes: 20 },
  start: LONDON_START,
  startSource: 'gps',
})[0]!;
const line: Line = decodePolyline(loop.geometry);
const walk = syntheticWalk(line, { startT: T0 + 5_000, speedMps: 1.9, seed: 7 });
const START_FIX: Fix = { ...walk.fixes[0]!, t: T0, accuracy: 5 };
const fixes = walk.fixes.filter((_, i) => i % 6 === 0);

cases('04-walking', async (page, theme) => {
  await installFakeGeolocation(page);
  await page.clock.install({ time: T0 });
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
  await page.goto('/');
  await page.evaluate(
    ({ loop: l, first, route }) => {
      window.__geo.set(first);
      const state = { usr: { loopId: l.id, loop: l }, key: 'x0', idx: 1 };
      history.pushState(state, '', route);
      window.dispatchEvent(new PopStateEvent('popstate', { state }));
    },
    { loop, first: START_FIX, route: WALKING_PATH },
  );
  const screen = page.getByTestId('walking-screen');
  await expect(screen).toHaveAttribute('data-status', 'recording');
  await page.clock.runFor(1_000);
  await shot(page, '04-walking-start', theme);
  await page.evaluate(
    ({ list, t0 }) => {
      const shift = Date.now() - t0;
      window.__geo.play(list.map((f) => ({ ...f, t: f.t + shift })));
    },
    { list: fixes, t0: T0 },
  );
  for (let s = 0; s < 9 * 60; s += 30) await page.clock.runFor(30_000);
  await expect
    .poll(async () => Number(await screen.getAttribute('data-progress')))
    .toBeGreaterThan(0.4);
  const notice = page.getByTestId('screen-on-notice');
  if (await notice.isVisible()) await notice.getByRole('button').click();
  await page.clock.runFor(1_000);
  await shot(page, '04-walking-midway', theme);
  await expect(page.getByRole('button', { name: 'Nearest bin' })).toBeVisible();
  await shot(page, '04-walking-bin-label', theme);
});

// -- summary, walks, stats ----------------------------------------------------------------

async function openSummary(page: Page, id: string) {
  await page.goto(summaryPath(id));
  await expect(
    page.getByRole('heading', { level: 1, name: /walk/i }).first(),
  ).toBeVisible();
  await page.waitForTimeout(2500);
}

cases('05-summary', async (page, theme) => {
  await seed(page, [fixtureFinished('x0-sum', { durationSec: 41 * 60 })]);
  await openSummary(page, 'x0-sum');
  await shot(page, '05-summary-top', theme);
  await shot(page, '05-summary-full', theme, { full: true });
});

cases('05-summary-nudge', async (page, theme) => {
  const three = walkHistory().slice(0, 3);
  await seed(page, three);
  await openSummary(page, three[0]!.id);
  await shot(page, '05-summary-nudge-walk3', theme, { full: true });
});

cases('05-summary-200', async (page, theme) => {
  await seed(page, [fixtureFinished('x0-sum', { durationSec: 41 * 60 })]);
  await openSummary(page, 'x0-sum');
  await scale(page, 200);
  await shot(page, '05-summary-200pct', theme, { full: true });
});

cases('06-walks-empty', async (page, theme) => {
  await seed(page, []);
  await page.goto('/walks');
  await page.waitForTimeout(800);
  await shot(page, '06-walks-empty', theme, { full: true });
});

cases('06-walks', async (page, theme) => {
  await seed(page, walkHistory());
  await page.goto('/walks');
  await expect(page.getByTestId('walk-row').first()).toBeVisible();
  await shot(page, '06-walks-locked', theme, { full: true });
});

cases(
  '06-walks-unlocked',
  async (page, theme) => {
    await seed(page, walkHistory());
    await page.goto('/walks');
    await expect(page.getByTestId('walk-row').first()).toBeVisible();
    await shot(page, '06-walks-unlocked', theme, { full: true });
  },
  { locked: false },
);

cases('06-walks-200', async (page, theme) => {
  await seed(page, walkHistory());
  await page.goto('/walks');
  await expect(page.getByTestId('walk-row').first()).toBeVisible();
  await scale(page, 200);
  await shot(page, '06-walks-200pct', theme, { full: true });
});

cases('06-walk-detail', async (page, theme) => {
  const walks = walkHistory();
  await seed(page, walks);
  await page.goto(walkDetailPath(walks[0]!.id));
  await page.waitForTimeout(3000);
  await shot(page, '06-walk-detail', theme, { full: true });
});

cases('07-stats-empty', async (page, theme) => {
  await seed(page, []);
  await page.goto('/stats');
  await page.waitForTimeout(800);
  await shot(page, '07-stats-empty', theme, { full: true });
});

cases('07-stats', async (page, theme) => {
  await seed(page, walkHistory());
  await page.goto('/stats');
  await page.waitForTimeout(2500);
  await shot(page, '07-stats-locked', theme, { full: true });
});

cases(
  '07-stats-unlocked',
  async (page, theme) => {
    await seed(page, walkHistory());
    await page.goto('/stats');
    await page.getByText('Month', { exact: true }).click();
    await expect(page.getByTestId('all-walks-map')).toBeVisible();
    await page.waitForTimeout(2500);
    await shot(page, '07-stats-unlocked', theme, { full: true });
  },
  { locked: false },
);

cases('07-stats-200', async (page, theme) => {
  await seed(page, walkHistory());
  await page.goto('/stats');
  await page.waitForTimeout(1500);
  await scale(page, 200);
  await shot(page, '07-stats-200pct', theme, { full: true });
});

// -- settings, paywall, legal, shared loop, 404 ----------------------------------------------

cases('08-settings', async (page, theme) => {
  await page.goto('/settings');
  await page.waitForTimeout(800);
  await shot(page, '08-settings-locked', theme, { full: true });
});

cases('08-settings-delete', async (page, theme) => {
  await page.goto('/settings');
  const del = page.getByRole('button', { name: 'Delete all data' });
  await del.scrollIntoViewIfNeeded();
  await shot(page, '08-settings-delete', theme);
  await scale(page, 200);
  await del.scrollIntoViewIfNeeded();
  await shot(page, '08-settings-delete-200pct', theme);
});

cases(
  '08-settings-unlocked',
  async (page, theme) => {
    await page.goto('/settings');
    await page.waitForTimeout(800);
    await shot(page, '08-settings-unlocked', theme, { full: true });
  },
  { locked: false },
);

cases('08-settings-200', async (page, theme) => {
  await page.goto('/settings');
  await page.waitForTimeout(500);
  await scale(page, 200);
  await shot(page, '08-settings-200pct', theme, { full: true });
});

cases('09-paywall', async (page, theme) => {
  await seed(page, walkHistory());
  await page.goto('/walks');
  await expect(page.getByTestId('walk-row').first()).toBeVisible();
  await page.getByTestId('lock-chip').first().click();
  const sheet = page.getByRole('dialog').first();
  await expect(sheet).toBeVisible();
  await page.waitForTimeout(800);
  await shot(page, '09-paywall-open', theme);
  const next = page.getByRole('region', { name: /./ }).first();
  void next;
  await scale(page, 200);
  await shot(page, '09-paywall-200pct', theme);
});

for (const [name, route] of [
  ['10-privacy', '/privacy'],
  ['10-terms', '/terms'],
  ['11-not-found', '/no-such-page'],
] as const) {
  cases(name, async (page, theme) => {
    await page.goto(route);
    await page.waitForTimeout(800);
    await shot(page, name, theme, { full: true });
  });
}

cases('12-shared-loop', async (page, theme) => {
  const link = buildLoopLink(
    { geometry: loop.geometry, distanceM: loop.distanceM, greenShare: 0.7, autoName: 'Common loop' },
    'http://localhost:5190',
  );
  await page.goto(link);
  await page.waitForTimeout(3000);
  await shot(page, '12-shared-loop', theme);
});

cases('12-shared-loop-bad', async (page, theme) => {
  await page.goto('/#/loop=garbage');
  await page.waitForTimeout(1500);
  await shot(page, '12-shared-loop-bad-link', theme);
});

// Tabs and Settings scroll inside their own container, so a full-page shot only captures one
// viewport: these take the whole screen on a tall viewport instead.
for (const [name, route, locked] of [
  ['14-settings-tall', '/settings', true],
  ['14-walks-tall', '/walks', true],
  ['14-stats-tall-unlocked', '/stats', false],
  ['14-home-tall', '/?state=ready', true],
] as const) {
  cases(
    name,
    async (page, theme) => {
      await page.setViewportSize({ width: 375, height: 2000 });
      await seed(page, walkHistory());
      await page.goto(route);
      await page.waitForTimeout(2500);
      await shot(page, name, theme);
    },
    { locked },
  );
}

cases('13-desktop-width', async (page, theme) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed(page, walkHistory());
  await page.goto('/?state=ready');
  await page.waitForTimeout(800);
  await shot(page, '13-home-desktop-1280', theme);
});

// fixtureLoop is imported for seeding only.
void fixtureLoop;
