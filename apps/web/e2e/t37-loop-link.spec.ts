// T37, "Send a loop with no server": the loop's line goes in the link's fragment (`#/loop=...`),
// and opening the link shows the loop on the map, ready to start, without asking the Worker.
//
//   - sending: the loops screen's "Send this loop" says what the link shows before anything is
//     sent, and then hands the sheet a link whose fragment decodes to the loop;
//   - opening: the loop is on the map, the address loses its fragment at once, nothing the page
//     requests contains the loop, and nothing goes to the Worker;
//   - bad links (cut short, oversized, nonsense) say so calmly;
//   - a link pasted while the app is open works (the page does not reload then);
//   - axe, and the text sizes of the founder's phone (130% and 200%), light and dark.
//
// London starts only (the fixtures' Clapham Common).
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { LOOPS_PATH } from '../src/features/loops/contract';
import { LONDON_QUERY, makeLoops } from '../src/features/loops/fixtures';
import {
  buildLoopLink,
  decodeLoopFragment,
  LOOP_FRAGMENT_PREFIX,
} from '../src/features/share/loopLink';
import { loopLinkStrings } from '../src/features/share/loopLinkStrings';
import { SHARED_LOOP_PATH } from '../src/features/share/sharedLoopBoot';
import { WALKING_PATH } from '../src/features/walking/paths';
import { strings } from '../src/strings';
import { evidence } from './evidence';
import { stubBasemap } from './map-support';
import { settled } from './motion-support';
import { firstVisit } from './storage';

const LONDON = { latitude: 51.4618, longitude: -0.1384 };
test.use({ geolocation: LONDON, permissions: ['geolocation'] });

const EVIDENCE = Boolean(process.env.EVIDENCE_TASK);
const ORIGIN = 'http://localhost';
const [loop] = makeLoops(LONDON_QUERY);
const LINK = buildLoopLink(loop!, ORIGIN);
const FRAGMENT = LINK.slice(LINK.indexOf('#'));
const PAYLOAD = FRAGMENT.slice(LOOP_FRAGMENT_PREFIX.length);

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-light', 'one project: the layout does not change');
  await stubBasemap(page);
  await page.setViewportSize({ width: EVIDENCE ? 375 : 360, height: 740 });
});

const scaleText = (page: Page, percent: number) =>
  page.addStyleTag({ content: `html { font-size: ${percent}% !important; }` });

async function sharedReady(page: Page) {
  await expect(page.getByTestId('shared-loop')).toBeVisible();
  const map = page.getByTestId('walk-map');
  await expect(map).toHaveAttribute('data-map-loaded', 'true');
  await expect(map).toHaveAttribute('data-route-state', 'drawn');
}

/** Everything the page asks for, so a test can say what it did not ask for. */
function watchRequests(page: Page) {
  const urls: string[] = [];
  page.on('request', (r) => urls.push(r.url()));
  return urls;
}

// -- sending -----------------------------------------------------------------------

test.describe('sending a loop', () => {
  async function openLoops(page: Page) {
    // The tab's share sheet, recorded: a link goes to it only when "Send link" is pressed.
    await page.addInitScript(() => {
      const w = window as unknown as { __shared: unknown[] };
      w.__shared = [];
      Object.defineProperty(navigator, 'share', {
        configurable: true,
        value: (data: unknown) => {
          w.__shared.push(data);
          return Promise.resolve();
        },
      });
    });
    await page.goto('/?state=ready');
    await page.getByRole('radio', { name: strings.goal.minutes(40), exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${LOOPS_PATH}$`));
    await expect(page.getByTestId('loop-card').first()).toBeVisible();
    await expect(page.getByTestId('walk-map')).toHaveAttribute('data-route-state', 'drawn');
  }

  test('says what the link shows first, then shares a link that holds the loop', async ({
    page,
  }, testInfo) => {
    await openLoops(page);
    await evidence(page, testInfo, 'send-1-button');
    await page.getByTestId('send-loop').click();
    await expect(page.getByTestId('send-loop-privacy')).toHaveText(loopLinkStrings.send.privacy);
    expect(
      await page.evaluate(() => (window as never as { __shared: unknown[] }).__shared),
    ).toEqual([]);
    await evidence(page, testInfo, 'send-2-privacy-line');
    await page.getByTestId('send-loop-action').click();
    await expect
      .poll(() => page.evaluate(() => (window as never as { __shared: unknown[] }).__shared.length))
      .toBe(1);
    const [shared] = await page.evaluate(
      () =>
        (window as never as { __shared: { url: string; title: string; text: string }[] }).__shared,
    );
    const url = new URL(shared!.url);
    expect(url.origin).toBe(new URL(page.url()).origin);
    expect(url.pathname + url.search).toBe('/');
    expect(url.hash.startsWith(LOOP_FRAGMENT_PREFIX)).toBe(true);
    expect(shared!.url.length).toBeLessThan(500);
    // The loop on the screen is the one that was sent.
    const decoded = decodeLoopFragment(url.hash);
    expect(decoded?.ok).toBe(true);
    const shown = await page.getByTestId('loop-card').first().getByRole('heading').textContent();
    expect(decoded?.ok && decoded.loop.name).toBe(shown);
  });

  for (const scale of [130, 200]) {
    test(`fits at ${scale}% text`, async ({ page }, testInfo) => {
      await openLoops(page);
      await scaleText(page, scale);
      await page.getByTestId('send-loop').click();
      const panel = page.getByTestId('send-loop-panel');
      await expect(panel).toBeVisible();
      // The dialog is whole on the screen: its buttons are inside the viewport.
      const action = await page.getByTestId('send-loop-action').boundingBox();
      const cancel = await page.getByTestId('send-loop-cancel').boundingBox();
      const view = page.viewportSize()!;
      for (const box of [action, cancel]) {
        expect(box!.y).toBeGreaterThanOrEqual(0);
        expect(box!.y + box!.height).toBeLessThanOrEqual(view.height);
        expect(box!.x + box!.width).toBeLessThanOrEqual(view.width);
      }
      // Nothing sticks out sideways.
      const wide = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      expect(wide).toBe(false);
      await evidence(page, testInfo, `send-text-${scale}`);
    });
  }

  test('"Not now" closes the dialog and puts focus back on the button', async ({ page }) => {
    await openLoops(page);
    await page.getByTestId('send-loop').click();
    await expect(page.getByTestId('send-loop-panel')).toBeVisible();
    await page.getByTestId('send-loop-cancel').click();
    await expect(page.getByTestId('send-loop-panel')).toHaveCount(0);
    await expect(page.getByTestId('send-loop')).toBeFocused();
  });

  test('axe: the button and its open panel', async ({ page }) => {
    await openLoops(page);
    const closed = await new AxeBuilder({ page }).include('[data-testid=send-loop]').analyze();
    expect(closed.violations).toEqual([]);
    await page.getByTestId('send-loop').click();
    await expect(page.getByTestId('send-loop-panel')).toBeVisible();
    // axe reads colour through opacity: check once the dialog and its scrim have finished fading in.
    await settled(page.locator('body'));
    const open = await new AxeBuilder({ page }).analyze();
    expect(open.violations).toEqual([]);
  });

  test('copies the link when the browser has no share sheet', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
    });
    await page.goto('/?state=ready');
    await page.getByRole('radio', { name: strings.goal.minutes(40), exact: true }).click();
    await expect(page.getByTestId('loop-card').first()).toBeVisible();
    await page.getByTestId('send-loop').click();
    await page.getByTestId('send-loop-action').click();
    await expect(page.getByTestId('send-loop-status')).toHaveText(loopLinkStrings.send.copied);
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain(`/${LOOP_FRAGMENT_PREFIX}`);
  });
});

// -- opening -----------------------------------------------------------------------

test.describe('opening a loop link', () => {
  test('shows the loop on the map, ready to start, and asks the Worker for nothing', async ({
    page,
  }, testInfo) => {
    const requests = watchRequests(page);
    await page.goto(`/${FRAGMENT}`);
    await sharedReady(page);
    await expect(page).toHaveURL(new RegExp(`${SHARED_LOOP_PATH}$`));
    // The fragment is gone from the address, and from the history entry.
    expect(await page.evaluate(() => location.href)).not.toContain('loop=');
    expect(await page.evaluate(() => location.hash)).toBe('');
    await expect(page.getByTestId('shared-loop-name')).toHaveText(loop!.autoName);
    await expect(page.getByTestId('shared-loop-private')).toHaveText(loopLinkStrings.open.private);
    await expect(page.getByTestId('shared-start')).toBeVisible();
    await evidence(page, testInfo, 'open-1-loop');

    // No request carried the loop (a fragment is never sent), and none went to the Worker.
    expect(requests.filter((u) => u.includes(PAYLOAD) || u.includes('loop='))).toEqual([]);
    expect(requests.filter((u) => /:8787|:8791|workers\.dev/.test(u))).toEqual([]);
    // A reload keeps the loop (the page's own history entry holds it), still without a fragment.
    await page.reload();
    await sharedReady(page);
    expect(await page.evaluate(() => location.href)).not.toContain('loop=');
  });

  test('Start walk begins a walk on that loop', async ({ page }) => {
    await page.goto(`/${FRAGMENT}`);
    await sharedReady(page);
    await page.getByTestId('shared-start').click();
    await expect(page).toHaveURL(new RegExp(`${WALKING_PATH}$`));
  });

  test('"Not now" goes to Walk', async ({ page }) => {
    await page.goto(`/${FRAGMENT}`);
    await sharedReady(page);
    await page.getByRole('button', { name: loopLinkStrings.open.notNow }).click();
    await expect(page).toHaveURL(/\/$/);
  });

  test.describe('on a first visit', () => {
    // A friend's first visit is often a loop link: the loop wins, and the intro (T34) waits.
    test.use({ storageState: firstVisit });

    test('opens the loop, not the intro; "Not now" then shows the intro', async ({ page }) => {
      await page.goto(`/${FRAGMENT}`);
      await sharedReady(page);
      await expect(page).toHaveURL(new RegExp(`${SHARED_LOOP_PATH}$`));
      await page.getByRole('button', { name: loopLinkStrings.open.notNow }).click();
      await expect(page).toHaveURL(/\/welcome$/);
    });
  });

  test('opens a link pasted while the app is already open', async ({ page }) => {
    await page.goto('/');
    await expect(
      page.getByRole('radio', { name: strings.goal.minutes(40), exact: true }),
    ).toBeVisible();
    await page.evaluate((hash) => {
      location.hash = hash;
    }, FRAGMENT);
    await sharedReady(page);
    expect(await page.evaluate(() => location.hash)).toBe('');
  });

  for (const [name, fragment, problem] of [
    ['cut short', FRAGMENT.slice(0, 30), 'unreadable'],
    ['nonsense', `${LOOP_FRAGMENT_PREFIX}!!not-a-loop!!`, 'unreadable'],
    ['oversized', `${LOOP_FRAGMENT_PREFIX}${'A'.repeat(20_000)}`, 'too-big'],
  ] as const) {
    test(`a link that is ${name} says so calmly`, async ({ page }, testInfo) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(`/${fragment}`);
      const box = page.getByTestId('shared-loop-problem');
      await expect(box).toHaveAttribute('data-problem', problem);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        loopLinkStrings.problem.title,
      );
      expect(await page.evaluate(() => location.hash)).toBe('');
      expect(errors).toEqual([]);
      const axe = await new AxeBuilder({ page }).analyze();
      expect(axe.violations).toEqual([]);
      await evidence(page, testInfo, `open-bad-${problem}-${name.replace(' ', '-')}`);
      await page.getByRole('button', { name: loopLinkStrings.problem.action }).click();
      await expect(page).toHaveURL(/\/$/);
    });
  }

  test('axe on the opened loop', async ({ page }) => {
    await page.goto(`/${FRAGMENT}`);
    await sharedReady(page);
    const axe = await new AxeBuilder({ page }).analyze();
    expect(axe.violations).toEqual([]);
  });

  for (const scale of [130, 200]) {
    test(`fits at ${scale}% text`, async ({ page }, testInfo) => {
      await page.goto(`/${FRAGMENT}`);
      await scaleText(page, scale);
      await sharedReady(page);
      const start = page.getByTestId('shared-start');
      await start.scrollIntoViewIfNeeded();
      await expect(start).toBeVisible();
      const box = await start.boundingBox();
      const view = page.viewportSize()!;
      expect(box!.x + box!.width).toBeLessThanOrEqual(view.width);
      expect(box!.y + box!.height).toBeLessThanOrEqual(view.height);
      const wide = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      expect(wide).toBe(false);
      // Whatever scrolls can be reached from a keyboard.
      const axe = await new AxeBuilder({ page }).analyze();
      expect(axe.violations).toEqual([]);
      await evidence(page, testInfo, `open-text-${scale}`);
    });
  }
});

// -- dark, for the evidence run ------------------------------------------------------

test.describe('dark', () => {
  test.skip(!EVIDENCE, 'screenshots only');
  test.use({ colorScheme: 'dark' });

  test('the send panel and the opened loop', async ({ page }, testInfo) => {
    await page.goto('/?state=ready');
    await page.getByRole('radio', { name: strings.goal.minutes(40), exact: true }).click();
    await expect(page.getByTestId('loop-card').first()).toBeVisible();
    await expect(page.getByTestId('walk-map')).toHaveAttribute('data-route-state', 'drawn');
    await page.getByTestId('send-loop').click();
    await evidence(page, testInfo, 'send-dark');
    await page.goto(`/${FRAGMENT}`);
    await sharedReady(page);
    await evidence(page, testInfo, 'open-dark');
    await page.goto(`/${FRAGMENT.slice(0, 30)}`);
    await expect(page.getByTestId('shared-loop-problem')).toBeVisible();
    await evidence(page, testInfo, 'open-bad-dark');
  });
});
