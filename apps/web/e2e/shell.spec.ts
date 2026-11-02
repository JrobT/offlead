import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { devStrings } from '../src/app/dev/devStrings';
import { strings } from '../src/strings';
import { evidence } from './evidence';
import { settled } from './motion-support';

// Hex values live here (and only here) to prove the tokens resolve to the
// DESIGN.md colours; components never contain them.
const expected = {
  light: {
    bg: '#FFFFFF',
    text: '#122117',
    muted: '#4D5C52',
    primary: '#14532D',
    soft: '#E3F0E6',
    accent: '#B0245F',
    subtle: '#DCE5DD',
  },
  dark: {
    bg: '#0C1410',
    text: '#EAF1EC',
    muted: '#A2B3A8',
    primary: '#86DCA8',
    soft: '#173524',
    accent: '#FF7FB0',
    subtle: '#283930',
  },
} as const;

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function parseRgb(css: string): [number, number, number] {
  const c = css.match(/color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)/);
  if (c)
    return [
      Math.round(Number(c[1]) * 255),
      Math.round(Number(c[2]) * 255),
      Math.round(Number(c[3]) * 255),
    ];
  const m = css.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!m) throw new Error(`Not an rgb colour: ${css}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

const luminance = ([r, g, b]: [number, number, number]) =>
  (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

const isDark = (testInfo: TestInfo) => testInfo.project.name.includes('dark');
const scheme = (testInfo: TestInfo) => (isDark(testInfo) ? 'dark' : 'light');
const opposite = (testInfo: TestInfo) => (isDark(testInfo) ? 'light' : 'dark');

/**
 * The desktop project repeats only what the wide layout changes: the tab bar and the screens under
 * axe. Theme storage, history, dev pages and copy are the same on any width, and the phone project
 * covers them.
 */
const phoneOnly = (testInfo: TestInfo) =>
  test.skip(testInfo.project.name === 'desktop-light', 'The same on any width.');

const tabBar = (page: Page) => page.getByRole('navigation', { name: strings.nav.label });
const tab = (page: Page, name: string) => tabBar(page).getByRole('link', { name, exact: true });
const bodyColour = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.body).backgroundColor).then(parseRgb);

async function ready(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  // Axe reads colours through opacity, so let a fade-in finish first (loading to content, M9).
  await settled(page.locator('body'));
}

async function closeUp(target: Locator, testInfo: TestInfo, name: string) {
  const task = process.env.EVIDENCE_TASK;
  if (!task) return;
  const dir = path.resolve(import.meta.dirname, '../../../docs/evidence', task);
  await mkdir(dir, { recursive: true });
  const box = await target.boundingBox();
  if (!box) throw new Error('No box for close-up');
  await target.page().screenshot({
    path: path.join(dir, `${name}--${testInfo.project.name}.png`),
    clip: { x: box.x, y: box.y, width: box.width, height: box.height },
  });
}

/** Reads the settings row straight from IndexedDB, bypassing the app's own code. */
function storedSettings(page: Page) {
  return page.evaluate(
    () =>
      new Promise<Record<string, unknown> | undefined>((resolve, reject) => {
        const open = indexedDB.open('offlead');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const get = open.result.transaction('settings').objectStore('settings').get('app');
          get.onerror = () => reject(get.error);
          get.onsuccess = () => {
            open.result.close();
            resolve(get.result as Record<string, unknown> | undefined);
          };
        };
      }),
  );
}

test.describe('tabs and navigation', () => {
  test('the three tabs and Settings work', async ({ page }, testInfo) => {
    await page.goto('/');
    await expect(
      page.getByRole('heading', { level: 1, name: strings.home.question }),
    ).toBeVisible();
    await expect(page.getByTestId('teemo')).toHaveAttribute('data-pose', 'idle');
    await ready(page);
    // A black dog needs the 3px #cbd7cf outline on dark (DESIGN.md section 7), none on light.
    const readOutline = () =>
      page
        .locator('[data-testid="teemo"] [data-layer="outline"] path')
        .first()
        .evaluate((el) => getComputedStyle(el).fill);
    // Polled: the fill is empty for a moment on a slow runner before the theme's variables apply.
    if (scheme(testInfo) === 'dark') {
      await expect.poll(async () => parseRgb(await readOutline())).toEqual(rgb('#cbd7cf'));
    } else {
      await expect.poll(readOutline).toBe('rgba(0, 0, 0, 0)');
    }
    await evidence(page, testInfo, 'walk');

    await tab(page, 'Stats').click();
    await expect(page).toHaveURL(/\/stats$/);
    await expect(page.getByRole('heading', { level: 1, name: strings.stats.title })).toBeVisible();
    await expect(page.getByText(strings.stats.emptyTitle)).toBeVisible();
    await expect(page).toHaveTitle('Stats · Offlead');
    await evidence(page, testInfo, 'stats');

    await tab(page, 'Walks').click();
    await expect(page).toHaveURL(/\/walks$/);
    await expect(page.getByRole('heading', { level: 1, name: strings.walks.title })).toBeVisible();
    await expect(page.getByText(strings.walks.emptyTitle)).toBeVisible();
    await expect(page.getByTestId('teemo')).toHaveAttribute('data-pose', 'rest');
    await evidence(page, testInfo, 'walks');

    // The empty-state button leads back to Walk.
    await page.getByRole('button', { name: 'Find a walk' }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(
      page.getByRole('heading', { level: 1, name: strings.home.question }),
    ).toBeVisible();

    // Settings is behind the gear on Walk, with its own Back control.
    await page.getByRole('link', { name: strings.nav.settings }).click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(
      page.getByRole('heading', { level: 1, name: strings.settings.title }),
    ).toBeVisible();
    await expect(tabBar(page)).toHaveCount(0);
    await evidence(page, testInfo, 'settings');
    await page.getByRole('button', { name: strings.nav.back }).click();
    await expect(page).toHaveURL(/\/$/);
  });

  test('tab switches replace history; Settings is a push; deep links work', async ({
    page,
  }, testInfo) => {
    phoneOnly(testInfo);
    await page.goto('/');
    const length = () => page.evaluate(() => window.history.length);
    const idx = () => page.evaluate(() => (window.history.state as { idx?: number })?.idx ?? 0);
    const start = await length();
    await tab(page, 'Stats').click();
    await tab(page, 'Walks').click();
    await tab(page, 'Walk').click();
    // Back would not have to step through every tab visited.
    expect(await length()).toBe(start);
    expect(await idx()).toBe(0);

    await page.getByRole('link', { name: strings.nav.settings }).click();
    await expect(page).toHaveURL(/\/settings$/);
    expect(await length()).toBe(start + 1);
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);

    await page.goto('/stats');
    await expect(page.getByRole('heading', { level: 1, name: strings.stats.title })).toBeVisible();
    await expect(tab(page, 'Stats')).toHaveAttribute('aria-current', 'page');
    // A deep link has no earlier entry, so the on-screen Back goes to Walk.
    await page.goto('/settings');
    await page.getByRole('button', { name: strings.nav.back }).click();
    await expect(page).toHaveURL(/\/$/);
  });

  test('focus moves to the new screen heading after a route change', async ({ page }) => {
    await page.goto('/');
    const focused = () => page.evaluate(() => document.activeElement?.tagName ?? '');
    await tab(page, 'Stats').click();
    await expect(page.getByRole('heading', { level: 1, name: strings.stats.title })).toBeFocused();
    expect(await focused()).toBe('H1');
    await tab(page, 'Walks').click();
    await expect(page.getByRole('heading', { level: 1, name: strings.walks.title })).toBeFocused();
    await tab(page, 'Walk').click();
    await page.getByRole('link', { name: strings.nav.settings }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: strings.settings.title }),
    ).toBeFocused();
  });

  test('unknown URLs say so and lead home', async ({ page }, testInfo) => {
    phoneOnly(testInfo);
    await page.goto('/nowhere');
    await expect(page.getByText(strings.notFound.title)).toBeVisible();
    await page.getByRole('button', { name: strings.notFound.action }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: strings.home.question }),
    ).toBeVisible();
  });
});

test.describe('tab bar (DESIGN.md §6)', () => {
  test('active tab: filled icon, primary label, primary-soft pill; inactive: regular, muted', async ({
    page,
  }, testInfo) => {
    const want = expected[scheme(testInfo)];
    await page.goto('/walks');
    await ready(page);

    const style = (name: string) =>
      tab(page, name).evaluate((link) => {
        const pill = link.querySelector('[data-testid="tab-pill"]') as HTMLElement;
        const label = pill.querySelector('span') as HTMLElement;
        const icon = pill.querySelector('svg') as SVGElement;
        return {
          active: link.getAttribute('aria-current') === 'page',
          pillBg: getComputedStyle(pill).backgroundColor,
          pillRadius: getComputedStyle(pill).borderTopLeftRadius,
          labelColour: getComputedStyle(label).color,
          labelSize: getComputedStyle(label).fontSize,
          labelWeight: getComputedStyle(label).fontWeight,
          iconColour: getComputedStyle(icon).color,
          iconWeight: icon.getAttribute('data-weight'),
          iconSize: [icon.getBoundingClientRect().width, icon.getBoundingClientRect().height],
          iconHidden: icon.getAttribute('aria-hidden'),
          link: [link.getBoundingClientRect().width, link.getBoundingClientRect().height],
          pill: [pill.getBoundingClientRect().width, pill.getBoundingClientRect().height],
        };
      });

    const active = await style('Walks');
    expect(active.active).toBe(true);
    // The primary-soft pill is one shape that glides behind the active item (M1): it sits exactly
    // on the active item's box.
    const indicator = await page.getByTestId('tab-indicator').evaluate((el) => {
      const r = el.getBoundingClientRect();
      const on = document
        .querySelector('[data-testid="tab-pill"][data-active="true"]')
        ?.getBoundingClientRect();
      return {
        bg: getComputedStyle(el).backgroundColor,
        radius: getComputedStyle(el).borderTopLeftRadius,
        offBy: on
          ? Math.max(Math.abs(r.x - on.x), Math.abs(r.y - on.y), Math.abs(r.width - on.width))
          : 99,
      };
    });
    expect(parseRgb(indicator.bg)).toEqual(rgb(want.soft));
    expect(indicator.radius).toBe('999px');
    expect(indicator.offBy).toBeLessThanOrEqual(0.5);
    expect(parseRgb(active.labelColour)).toEqual(rgb(want.primary));
    expect(parseRgb(active.iconColour)).toEqual(rgb(want.primary));
    expect(active.iconWeight).toBe('fill');
    expect(active.pillRadius).toBe('999px');

    for (const name of ['Walk', 'Stats']) {
      const inactive = await style(name);
      expect(inactive.active).toBe(false);
      expect(inactive.pillBg).toBe('rgba(0, 0, 0, 0)');
      expect(parseRgb(inactive.labelColour)).toEqual(rgb(want.muted));
      expect(parseRgb(inactive.iconColour)).toEqual(rgb(want.muted));
      expect(inactive.iconWeight).toBe('regular');
    }

    // caption label (12px, 600), 24px decorative icon, 48px targets.
    expect(active.labelSize).toBe('12px');
    expect(active.labelWeight).toBe('600');
    expect(active.iconSize).toEqual([24, 24]);
    expect(active.iconHidden).toBe('true');
    for (const name of ['Walk', 'Walks', 'Stats']) {
      const { link } = await style(name);
      expect(link[0]).toBeGreaterThanOrEqual(48);
      expect(link[1]).toBeGreaterThanOrEqual(48);
    }

    // Filled and regular icons really are different drawings.
    const paths = await page.evaluate(() =>
      [...document.querySelectorAll('[data-testid="tab-pill"] svg')].map((s) => s.innerHTML),
    );
    expect(new Set(paths).size).toBe(3);

    // The bar: bg, at least 64px (plus the safe area, which is 0 in a browser).
    const bar = await tabBar(page).evaluate((el) => {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return { bg: cs.backgroundColor, height: r.height, bottom: r.bottom, shadow: cs.boxShadow };
    });
    expect(parseRgb(bar.bg)).toEqual(rgb(want.bg));
    expect(bar.height).toBeGreaterThanOrEqual(64);
    expect(bar.height).toBeLessThanOrEqual(66);
    expect(bar.shadow).toBe('none');
    expect(bar.bottom).toBeCloseTo(page.viewportSize()?.height ?? 0, 0);

    await closeUp(tabBar(page), testInfo, 'tabbar-walks-active');
    await tab(page, 'Stats').click();
    await settled(tabBar(page));
    await closeUp(tabBar(page), testInfo, 'tabbar-stats-active');
    await tab(page, 'Walk').click();
    await settled(tabBar(page));
    await closeUp(tabBar(page), testInfo, 'tabbar-walk-active');
  });

  test('works from the keyboard, with the focus ring on the pill', async ({ page }, testInfo) => {
    const want = expected[scheme(testInfo)];
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    // Tab order: Settings gear, the goal controls (T9), then the tab bar.
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: strings.nav.settings })).toBeFocused();
    await tab(page, 'Walk').focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(tab(page, 'Walk')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(tab(page, 'Walks')).toBeFocused();

    const ring = await tab(page, 'Walks')
      .locator('[data-testid="tab-pill"]')
      .evaluate((el) => {
        const cs = getComputedStyle(el);
        return {
          width: cs.outlineWidth,
          style: cs.outlineStyle,
          offset: cs.outlineOffset,
          colour: cs.outlineColor,
        };
      });
    expect(ring).toMatchObject({ width: '2px', style: 'solid', offset: '2px' });
    expect(parseRgb(ring.colour)).toEqual(rgb(want.accent));
    await closeUp(tabBar(page), testInfo, 'tabbar-keyboard-focus');

    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/walks$/);
    await expect(tab(page, 'Walks')).toHaveAttribute('aria-current', 'page');
  });

  test('exposes the current tab to assistive tech', async ({ page }, testInfo) => {
    phoneOnly(testInfo);
    await page.goto('/stats');
    const nav = tabBar(page);
    await expect(nav).toBeVisible();
    const snapshot = await nav.ariaSnapshot();
    expect(snapshot).toContain('link "Stats"');
    await expect(tab(page, 'Stats')).toHaveAttribute('aria-current', 'page');
    await expect(tab(page, 'Walk')).not.toHaveAttribute('aria-current', /.*/);
  });
});

test.describe('theme', () => {
  test.beforeEach(() => phoneOnly(test.info()));

  test('follows the system by default and creates the settings row', async ({ page }, testInfo) => {
    await page.goto('/settings');
    await expect(
      page
        .getByRole('radiogroup', { name: 'Theme' })
        .getByRole('radio', { name: strings.settings.theme.system }),
    ).toBeChecked();
    await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.*/);
    const bg = await bodyColour(page);
    if (isDark(testInfo)) expect(luminance(bg)).toBeLessThan(0.1);
    else expect(luminance(bg)).toBeGreaterThan(0.9);

    await expect
      .poll(() => storedSettings(page))
      .toMatchObject({
        key: 'app',
        theme: 'system',
        units: 'km',
        metresPerMinute: 72,
        metresPerStep: 0.7,
      });
    // No install id (decision 67).
    expect(await storedSettings(page)).not.toHaveProperty('installId');
  });

  test('an override persists across reloads, with no flash', async ({ page }, testInfo) => {
    const pick = opposite(testInfo);
    const label = strings.settings.theme[pick];
    await page.goto('/settings');
    await ready(page);
    // Settings is a lazy route: allow for a loaded machine.
    await expect.poll(() => storedSettings(page), { timeout: 15_000 }).toBeDefined();
    const first = await storedSettings(page);

    await page.locator('label', { hasText: new RegExp(`^${label}$`) }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', pick);
    const bg = await bodyColour(page);
    if (pick === 'dark') expect(luminance(bg)).toBeLessThan(0.1);
    else expect(luminance(bg)).toBeGreaterThan(0.9);
    await settled(page.locator('body')); // let the segmented thumb finish sliding
    // The browser's theme-color follows the forced theme, not just the system's.
    const metaColours = await page.evaluate(() =>
      [...document.querySelectorAll('meta[name="theme-color"]')].map((m) =>
        (m as HTMLMetaElement).content.toLowerCase(),
      ),
    );
    expect(metaColours).toEqual([expected[pick].bg.toLowerCase(), expected[pick].bg.toLowerCase()]);
    await evidence(page, testInfo, `settings-forced-${pick}`);
    await expect.poll(() => storedSettings(page)).toMatchObject({ theme: pick });
    expect(await storedSettings(page)).toEqual({ ...first, theme: pick });

    // Reload: the choice is still there, and the rest of the row is unchanged.
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', pick);
    await expect(page.getByRole('radio', { name: label })).toBeChecked();
    expect(await storedSettings(page)).toEqual({ ...first, theme: pick });

    // The override also holds on the other screens.
    await page.goto('/stats');
    await expect(page.locator('html')).toHaveAttribute('data-theme', pick);
    const statsBg = await bodyColour(page);
    if (pick === 'dark') expect(luminance(statsBg)).toBeLessThan(0.1);
    else expect(luminance(statsBg)).toBeGreaterThan(0.9);
    await evidence(page, testInfo, `stats-forced-${pick}`);
  });

  test('the theme is applied before the app code runs (no flash)', async ({ page }, testInfo) => {
    const pick = opposite(testInfo);
    await page.goto('/settings');
    await page
      .locator('label', { hasText: new RegExp(`^${strings.settings.theme[pick]}$`) })
      .click();
    await expect.poll(() => storedSettings(page)).toMatchObject({ theme: pick });

    // Stop the app bundle from loading at all: only index.html's inline
    // script can set the attribute, and it must have done so by now.
    await page.route('**/src/main.tsx*', (route) => route.abort());
    await page.reload();
    await expect(page.locator('#root')).toBeEmpty();
    await expect(page.locator('html')).toHaveAttribute('data-theme', pick);

    // Same for the system default: nothing is set, so the media query decides.
    await page.unroute('**/src/main.tsx*');
    await page.goto('/settings');
    await page
      .getByRole('radiogroup', { name: 'Theme' })
      .locator('label', { hasText: new RegExp(`^${strings.settings.theme.system}$`) })
      .click();
    await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.*/);
    await expect.poll(() => storedSettings(page)).toMatchObject({ theme: 'system' });
    await page.route('**/src/main.tsx*', (route) => route.abort());
    await page.reload();
    await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.*/);
  });

  test('Dexie is the source of truth if the first-paint mirror is lost', async ({
    page,
  }, testInfo) => {
    const pick = opposite(testInfo);
    await page.goto('/settings');
    await page
      .locator('label', { hasText: new RegExp(`^${strings.settings.theme[pick]}$`) })
      .click();
    await expect.poll(() => storedSettings(page)).toMatchObject({ theme: pick });

    await page.evaluate(() => localStorage.removeItem('offlead.theme'));
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', pick);
    expect(await page.evaluate(() => localStorage.getItem('offlead.theme'))).toBe(pick);
  });

  test('a theme picked on the gallery persists too', async ({ page }, testInfo) => {
    const pick = opposite(testInfo);
    await page.goto('/dev/ui');
    await page
      .locator('label', { hasText: new RegExp(`^${strings.settings.theme[pick]}$`) })
      .click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', pick);
    await expect.poll(() => storedSettings(page)).toMatchObject({ theme: pick });
    await page.goto('/settings');
    await expect(page.getByRole('radio', { name: strings.settings.theme[pick] })).toBeChecked();
  });
});

test.describe('dev pages', () => {
  test.beforeEach(() => phoneOnly(test.info()));

  test('/dev lists the pages, and /dev/ui and /dev/record still load', async ({
    page,
  }, testInfo) => {
    await page.goto('/dev');
    await expect(
      page.getByRole('heading', { level: 1, name: devStrings.indexTitle }),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: /\/dev\/ui/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /\/dev\/record/ })).toBeVisible();
    await evidence(page, testInfo, 'dev-index');

    await page.getByRole('link', { name: /\/dev\/ui/ }).click();
    await expect(page).toHaveURL(/\/dev\/ui$/);
    await expect(page.getByRole('heading', { name: 'Offlead UI kit' })).toBeVisible();

    await page.goto('/dev/record');
    await expect(page.getByRole('heading', { name: 'Screen-off recording' })).toBeVisible();
  });

  test('an unknown dev page says so', async ({ page }) => {
    await page.goto('/dev/nope');
    await expect(page.getByRole('heading', { name: devStrings.unknownTitle })).toBeVisible();
    await page.getByRole('link', { name: devStrings.indexTitle }).click();
    await expect(page).toHaveURL(/\/dev$/);
  });
});

test.describe('accessibility', () => {
  const screens: Array<[string, string]> = [
    ['walk', '/'],
    ['walks', '/walks'],
    ['stats', '/stats'],
    ['settings', '/settings'],
    ['not-found', '/nowhere'],
    ['dev-index', '/dev'],
  ];

  // One test for every screen: each costs a page load and an axe run, and a test of its own
  // costs a browser context on top.
  test('every screen has no axe violations', async ({ page }) => {
    for (const [name, url] of screens) {
      await page.goto(url);
      await expect(page.getByRole('heading').first(), name).toBeVisible();
      await ready(page);
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(results.violations, `${name}: ${JSON.stringify(results.violations, null, 2)}`).toEqual(
        [],
      );
    }
  });

  test('every tab and Settings are axe clean in the forced opposite theme', async ({
    page,
  }, testInfo) => {
    phoneOnly(testInfo);
    const pick = opposite(testInfo);
    await page.goto('/settings');
    await page
      .locator('label', { hasText: new RegExp(`^${strings.settings.theme[pick]}$`) })
      .click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', pick);
    for (const url of ['/settings', '/', '/walks', '/stats']) {
      await page.goto(url);
      await expect(page.getByRole('heading').first()).toBeVisible();
      await ready(page);
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(results.violations, `${url}: ${JSON.stringify(results.violations, null, 2)}`).toEqual(
        [],
      );
    }
  });

  test('200% text: nothing overflows and the tab bar stays reachable', async ({
    page,
  }, testInfo) => {
    await page.goto('/');
    await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
    await ready(page);
    for (const [name, label, url] of [
      ['walk', 'Walk', /\/$/],
      ['walks', 'Walks', /\/walks$/],
      ['stats', 'Stats', /\/stats$/],
    ] as const) {
      await tab(page, label).click();
      await expect(page).toHaveURL(url);
      const overflow = await page.evaluate(() => {
        const vw = document.documentElement.clientWidth;
        const bad = [...document.querySelectorAll('body *')]
          .filter((el) => el.getBoundingClientRect().right > vw + 1)
          .slice(0, 6)
          .map((el) => `${el.tagName}.${String(el.className).slice(0, 40)}`);
        return { scroll: document.documentElement.scrollWidth - vw, bad };
      });
      expect(overflow.scroll, overflow.bad.join('\n')).toBeLessThanOrEqual(1);
      for (const t of ['Walk', 'Walks', 'Stats']) {
        const box = await tab(page, t).boundingBox();
        const vh = page.viewportSize()?.height ?? 0;
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(48);
        expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(vh + 1);
      }
      // The label keeps clear of the pill's edge (padding in rem grows with the text).
      const clearance = await page.evaluate(() => {
        const pill = document.querySelector('[data-testid="tab-pill"][data-active="true"]');
        const label = pill?.querySelector('span');
        const icon = pill?.querySelector('svg');
        if (!pill || !label || !icon) return null;
        const p = pill.getBoundingClientRect();
        const l = label.getBoundingClientRect();
        const i = icon.getBoundingClientRect();
        return { top: i.top - p.top, bottom: p.bottom - l.bottom, gap: l.top - i.bottom };
      });
      expect(clearance?.top ?? 0).toBeGreaterThanOrEqual(4);
      expect(clearance?.bottom ?? 0).toBeGreaterThanOrEqual(4);
      expect(clearance?.gap ?? 0).toBeGreaterThan(0);
      await evidence(page, testInfo, `${name}-200pct`);
    }
    await page.goto('/settings');
    // Settings is a lazy chunk (the shell budget, SPEC §13): wait for the screen before measuring it.
    await expect(
      page.getByRole('heading', { level: 1, name: strings.settings.title }),
    ).toBeVisible();
    await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
    await ready(page);
    const scroll = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(scroll).toBeLessThanOrEqual(1);
    // Every segment label sits inside its slice of the track with room to spare,
    // and the selected label sits inside the thumb.
    const fit = await page.evaluate(() => {
      const thumb = document
        .querySelector('[data-testid="segment-thumb"]')
        ?.getBoundingClientRect();
      const labels = [...document.querySelectorAll('[role="radiogroup"] label')].map((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const text = range.getBoundingClientRect();
        const box = el.getBoundingClientRect();
        return {
          name: el.textContent,
          left: text.left - box.left,
          right: box.right - text.right,
          top: text.top - box.top,
          bottom: box.bottom - text.bottom,
          height: box.height,
        };
      });
      const selected = document.querySelector('[role="radiogroup"] label[data-selected]');
      const range = document.createRange();
      if (selected) range.selectNodeContents(selected);
      const sel = range.getBoundingClientRect();
      return {
        labels,
        inThumb: thumb
          ? {
              left: sel.left - thumb.left,
              right: thumb.right - sel.right,
              top: sel.top - thumb.top,
              bottom: thumb.bottom - sel.bottom,
            }
          : null,
      };
    });
    for (const l of fit.labels) {
      expect(l.left, `${l.name} left`).toBeGreaterThanOrEqual(6);
      expect(l.right, `${l.name} right`).toBeGreaterThanOrEqual(6);
      expect(l.top, `${l.name} top`).toBeGreaterThanOrEqual(4);
      expect(l.bottom, `${l.name} bottom`).toBeGreaterThanOrEqual(4);
      expect(l.height, `${l.name} height`).toBeGreaterThanOrEqual(44 * 2 - 1);
    }
    expect(fit.inThumb).not.toBeNull();
    for (const edge of Object.values(fit.inThumb ?? {})) expect(edge).toBeGreaterThanOrEqual(4);
    await evidence(page, testInfo, 'settings-200pct');
  });
});
