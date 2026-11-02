import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { loopStrings } from '../src/features/loops/loopStrings';
import { WALKING_PATH } from '../src/features/walking/paths';
import { strings } from '../src/strings';
import { stubBasemap } from './map-support';
import { settled } from './motion-support';
import { realMotion } from './storage';

// About motion itself: the app's real motion, not the e2e suite's fast motion (e2e/storage.ts).
test.use({ storageState: realMotion });

// Screen transitions (DESIGN.md §5, "Screens", M1): View Transitions started by the router, named
// on <html data-nav> while they run. Frames are held mid-way the moment a transition's animations
// start (`vt.ready`), so nothing here waits on time; the view-transition animations run on the
// document timeline, so they also settle on a paused fake clock.

declare global {
  interface Window {
    /** When set, the next transitions' animations are held at this many ms. */
    __holdAt?: number;
  }
}

const tabBar = (page: Page) => page.getByRole('navigation', { name: strings.nav.label });
const tab = (page: Page, name: string) => tabBar(page).getByRole('link', { name, exact: true });

async function holdTransitions(page: Page) {
  await page.addInitScript(() => {
    const start = document.startViewTransition?.bind(document);
    if (!start) return;
    document.startViewTransition = ((arg: ViewTransitionUpdateCallback) => {
      const transition = start(arg);
      const at = window.__holdAt;
      if (at !== undefined)
        transition.ready
          .then(() => {
            for (const a of document.getAnimations()) {
              a.pause();
              a.currentTime = at;
            }
          })
          .catch(() => undefined);
      return transition;
    }) as Document['startViewTransition'];
  });
}

/** Waits for the transition the last action started to be held, and describes the frame. */
async function heldFrame(page: Page) {
  await page.waitForFunction(
    () =>
      document.documentElement.hasAttribute('data-nav') &&
      document
        .getAnimations()
        .some(
          (a) =>
            a.playState === 'paused' &&
            (a.effect as KeyframeEffect | null)?.pseudoElement?.includes('view-transition'),
        ),
    null,
    { polling: 50 },
  );
  return page.evaluate(() => {
    const html = document.documentElement;
    const pseudo = (name: string) => getComputedStyle(html, name);
    const timing = (pseudoName: string) =>
      document
        .getAnimations()
        .find((a) => (a.effect as KeyframeEffect | null)?.pseudoElement === pseudoName)
        ?.effect?.getComputedTiming().duration;
    const m = new DOMMatrix(pseudo('::view-transition-new(root)').transform);
    return {
      kind: html.getAttribute('data-nav'),
      newX: m.m41,
      newY: m.m42,
      newOpacity: Number(pseudo('::view-transition-new(root)').opacity),
      newMs: timing('::view-transition-new(root)'),
      oldMs: timing('::view-transition-old(root)'),
      tabBarOld: pseudo('::view-transition-old(ol-tabbar)').opacity,
    };
  });
}

/** Lets the held transition play out and waits for it to end. */
async function release(page: Page) {
  await page.evaluate(() => {
    window.__holdAt = undefined;
    for (const a of document.getAnimations()) if (a.playState === 'paused') a.play();
  });
  await page.waitForFunction(() => !document.documentElement.hasAttribute('data-nav'), null, {
    polling: 50,
  });
}

const hold = (page: Page, ms: number) => page.evaluate((at) => (window.__holdAt = at), ms);

/** A mid-transition frame for docs/evidence (evidence runs only). */
async function frame(page: Page, testInfo: TestInfo, name: string) {
  const task = process.env.EVIDENCE_TASK;
  if (!task) return;
  const dir = path.resolve(import.meta.dirname, '../../../docs/evidence', task);
  await mkdir(dir, { recursive: true });
  await writeFile(
    path.join(dir, `${name}--${testInfo.project.name}.png`),
    await page.screenshot({ animations: 'allow' }),
  );
}

const pillX = (page: Page) =>
  page.getByTestId('tab-indicator').evaluate((el) => el.getBoundingClientRect().x);
const itemX = (page: Page, name: string) =>
  tab(page, name)
    .locator('[data-testid="tab-pill"]')
    .evaluate((el) => el.getBoundingClientRect().x);

test('screens slide and crossfade, the pill glides, taps work mid-way, a paused clock settles', async ({
  page,
}, testInfo) => {
  await holdTransitions(page);
  await page.clock.install({ time: new Date('2026-10-30T09:00:00Z') });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: strings.home.question })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const [walkX, statsX] = [await itemX(page, 'Walk'), await itemX(page, 'Stats')];

  // A tab switch: the screens crossfade, the bar is its own still layer, the pill is mid-glide.
  await hold(page, 100);
  await tab(page, 'Stats').click();
  const tabFrame = await heldFrame(page);
  expect(tabFrame).toMatchObject({ kind: 'tab', newX: 0, newY: 0, newMs: 250, oldMs: 200 });
  expect(tabFrame.tabBarOld).toBe('0');
  const mid = await pillX(page);
  expect(mid).toBeGreaterThan(walkX + 20);
  expect(mid).toBeLessThan(statsX);
  await frame(page, testInfo, 'tab-mid-100ms');
  await release(page);
  await expect(page.getByRole('heading', { level: 1, name: strings.stats.title })).toBeFocused();
  await settled(tabBar(page));
  expect(Math.abs((await pillX(page)) - statsX)).toBeLessThan(1);

  // Forward to Settings, a lazy screen not visited yet: it slides in from the right, and the new
  // frame already holds the screen (its chunk was fetched first), not an empty fallback.
  await tab(page, 'Walk').click();
  await release(page);
  await hold(page, 100);
  await page.getByRole('link', { name: strings.nav.settings }).click();
  const forward = await heldFrame(page);
  expect(forward).toMatchObject({ kind: 'forward', newY: 0, newMs: 300, oldMs: 200 });
  expect(forward.newX).toBeGreaterThan(0);
  expect(forward.newX).toBeLessThan(24);
  expect(forward.newOpacity).toBeGreaterThan(0);
  expect(forward.newOpacity).toBeLessThan(1);
  await expect(page.getByRole('heading', { level: 1, name: strings.settings.title })).toHaveCount(
    1,
  );
  await frame(page, testInfo, 'forward-mid-100ms');
  await release(page);

  // Back, from the on-screen control: in from the left.
  await hold(page, 100);
  await page.getByRole('button', { name: strings.nav.back }).click();
  const back = await heldFrame(page);
  expect(back.kind).toBe('back');
  expect(back.newX).toBeLessThan(0);
  expect(back.newX).toBeGreaterThan(-24);
  await frame(page, testInfo, 'back-mid-100ms');

  // A tap while a transition runs is not lost: it ends the transition and reaches the control.
  const gear = await page.getByRole('link', { name: strings.nav.settings }).boundingBox();
  if (!gear) throw new Error('No gear');
  await page.evaluate(() => (window.__holdAt = undefined)); // the tap's own navigation plays
  await page.touchscreen.tap(gear.x + gear.width / 2, gear.y + gear.height / 2);
  await expect(page).toHaveURL(/\/settings$/);
  await release(page);

  // The browser's Back is Back too.
  await hold(page, 100);
  await page.goBack();
  expect((await heldFrame(page)).kind).toBe('back');
  await release(page);

  // The walking screen crossfades without moving (lightened for the A15, SPEC 80; the CSS for its kind, on a transition started here).
  await hold(page, 0);
  await page.evaluate(() => {
    document.documentElement.setAttribute('data-nav', 'walking');
    void document
      .startViewTransition(() => undefined)
      .finished.then(() => document.documentElement.removeAttribute('data-nav'));
  });
  expect(await heldFrame(page)).toMatchObject({
    kind: 'walking',
    newX: 0,
    newY: 0,
    newOpacity: 0,
  });
  await release(page);

  // On a paused fake clock a transition still plays out.
  await page.clock.pauseAt(new Date('2026-10-30T09:05:00Z'));
  await tab(page, 'Walks').click();
  await page.waitForFunction(() => !document.documentElement.hasAttribute('data-nav'), null, {
    polling: 50,
  });
  await expect(page.getByRole('heading', { level: 1, name: strings.walks.title })).toBeVisible();
});

test('reduced motion: every screen change is a 150ms crossfade, the pill jumps', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await holdTransitions(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: strings.home.question })).toBeVisible();

  await hold(page, 0);
  await tab(page, 'Stats').click();
  expect(await heldFrame(page)).toMatchObject({ kind: 'tab', newX: 0, newMs: 150, oldMs: 150 });
  // The pill is already under Stats: no glide.
  expect(await page.getByTestId('tab-indicator').evaluate((el) => el.getAnimations().length)).toBe(
    0,
  );
  await release(page);

  await tab(page, 'Walk').click();
  await release(page);
  await hold(page, 0);
  await page.getByRole('link', { name: strings.nav.settings }).click();
  expect(await heldFrame(page)).toMatchObject({ kind: 'forward', newX: 0, newY: 0, newMs: 150 });
  await release(page);
});

/** Drops the database (a walk left unfinished would open "Resume or save" on the next visit). */
async function forgetWalks(page: Page) {
  if (!page.url().startsWith('http')) return;
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const request = indexedDB.deleteDatabase('offlead');
        request.onsuccess = request.onerror = request.onblocked = () => resolve();
      }),
  );
}

// Evidence runs only (EVIDENCE_TASK): the map screens mid-transition, in both themes and at 130%
// and 200% text, plus a quarter-speed recording for the GIF. Skipped otherwise: each map load costs
// seconds of CPU on CI's runner, and the tests above cover the behaviour.
test('evidence: map screens mid-transition', async ({ page, context }, testInfo) => {
  test.skip(!process.env.EVIDENCE_TASK, 'Evidence runs only.');
  test.setTimeout(180_000);
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 51.4618, longitude: -0.1384 });
  await stubBasemap(page);
  await holdTransitions(page);
  for (const [scheme, text] of [
    ['light', 100],
    ['dark', 100],
    ['light', 130],
    ['light', 200],
  ] as const) {
    const tag = `${scheme}${text === 100 ? '' : `-${text}pct`}`;
    await forgetWalks(page);
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/?state=ready');
    if (text !== 100)
      await page.addStyleTag({ content: `html { font-size: ${text}% !important; }` });
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    // Walk to the loops screen (a lazy map screen), held 120 ms in.
    await hold(page, 120);
    await page.getByRole('radio', { name: strings.goal.minutes(40), exact: true }).click();
    await heldFrame(page);
    await frame(page, testInfo, `loops-forward-mid-120ms-${tag}`);
    await release(page);
    await expect(page.getByTestId('loop-card').first()).toBeVisible();
    await expect(page.getByTestId('walk-map')).toHaveAttribute('data-map-loaded', 'true');
    if (text !== 100) continue;
    // Back from the loops screen: Walk comes in from the left over the map's last frame.
    await hold(page, 120);
    await page.getByRole('button', { name: strings.nav.back }).first().click();
    expect((await heldFrame(page)).kind).toBe('back');
    await frame(page, testInfo, `loops-back-mid-120ms-${tag}`);
    await release(page);
    await page.goForward();
    await release(page);
    await expect(page.getByTestId('walk-map')).toHaveAttribute('data-map-loaded', 'true');
    // The loops screen to walking: it crossfades.
    await hold(page, 120);
    await page.getByRole('button', { name: loopStrings.start }).click();
    expect((await heldFrame(page)).kind).toBe('walking');
    await frame(page, testInfo, `walking-rise-mid-120ms-${tag}`);
    await release(page);
    await expect(page).toHaveURL(new RegExp(`${WALKING_PATH}$`));
  }

  // Frames for the GIF (GIF_FRAMES=<dir>): each transition stepped 25 ms at a time, so the GIF
  // shows every frame of the motion whatever the machine's speed.
  const gifDir = process.env.GIF_FRAMES;
  if (!gifDir) return;
  await mkdir(gifDir, { recursive: true });
  let n = 0;
  const still = async (count: number) => {
    const shot = await page.screenshot();
    for (let i = 0; i < count; i++)
      await writeFile(path.join(gifDir, `f${String(n++).padStart(4, '0')}.png`), shot);
  };
  const stepThrough = async (act: () => Promise<unknown>) => {
    await hold(page, 0);
    await act();
    await heldFrame(page);
    for (let t = 25; t <= 325; t += 25) {
      await page.evaluate((at) => {
        for (const a of document.getAnimations()) if (a.playState === 'paused') a.currentTime = at;
      }, t);
      await still(1);
    }
    await release(page);
    await settled(page.locator('body'));
    await still(6);
  };
  await forgetWalks(page);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/?state=ready');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await still(6);
  await stepThrough(() => tab(page, 'Walks').click());
  await stepThrough(() => tab(page, 'Stats').click());
  await stepThrough(() => tab(page, 'Walk').click());
  await stepThrough(() => page.getByRole('link', { name: strings.nav.settings }).click());
  await stepThrough(() => page.getByRole('button', { name: strings.nav.back }).click());
  await stepThrough(() =>
    page.getByRole('radio', { name: strings.goal.minutes(40), exact: true }).click(),
  );
  await expect(page.getByTestId('walk-map')).toHaveAttribute('data-map-loaded', 'true');
  await still(4);
  await stepThrough(() => page.goBack());
});
