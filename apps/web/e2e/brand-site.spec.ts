// The brand site (offlead.uk), built and served as it ships (see `webServer` in
// playwright.config.ts). The living-map site (V3 to V6): the page structure, the navbar and its
// phone menu, the footer that is always last, no email on the page, the Play slot, readable content
// (with no script, and the moment it scrolls in), the living map and every fallback to its poster,
// the strict CSP, and axe in each state.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const BRAND = 'http://localhost:5174/';
const PAGES = ['/', '/privacy/', '/terms/'];

test.skip(({ browserName }) => browserName !== 'chromium', 'WebGL and WebP: Chromium only');

/** Chromium renders WebGL in software on a runner (SwiftShader); these flags keep it available. */
const GL_ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
// The default project is a phone; the site is checked as a desktop browser unless a test says otherwise.
test.use({
  launchOptions: { args: GL_ARGS },
  viewport: { width: 1440, height: 900 },
  isMobile: false,
  hasTouch: false,
  deviceScaleFactor: 1,
});

/** Run the map even on a software renderer (it skips only the weak-device checks). */
const force = (page: Page) =>
  page.addInitScript(() => {
    (window as unknown as { __offleadForce3d: boolean }).__offleadForce3d = true;
  });

const mapMode = (page: Page) => page.locator('html').getAttribute('data-map');

/** The page has loaded and the map has started (or decided not to). */
async function ready(page: Page, url = BRAND) {
  await page.goto(url);
  await expect(page.locator('html')).toHaveAttribute('data-map', /.+/);
}

async function jumpTo(page: Page, y: number | 'end') {
  await page.evaluate((to) => {
    document.documentElement.style.scrollBehavior = 'auto';
    window.scrollTo(0, to === 'end' ? document.documentElement.scrollHeight : to);
  }, y);
}

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

test.describe('structure', () => {
  test('a navbar with four anchors, one h1, the sections in order, and the footer last', async ({
    page,
  }) => {
    await ready(page);
    const nav = page.getByRole('navigation', { name: 'Sections' });
    for (const [name, href] of [
      ['How it works', '#how'],
      ['Features', '#features'],
      ['Privacy', '#privacy'],
      ['Pricing', '#pricing'],
    ] as const) {
      await expect(nav.getByRole('link', { name })).toHaveAttribute('href', href);
    }
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    const order = await page.evaluate(() =>
      [...document.querySelectorAll('body > header, main > section, body > footer')].map(
        (el) => el.className.split(' ')[0] || el.tagName.toLowerCase(),
      ),
    );
    expect(order).toEqual([
      'nav',
      'hero',
      'how',
      'film',
      'variety',
      'features',
      'share',
      'privacy',
      'pricing',
      'faq',
      'finale',
      'footer',
    ]);
  });

  test('a fixed navbar: clear over the hero, solid once scrolled', async ({ page }) => {
    await ready(page);
    const nav = page.locator('header.nav');
    await expect(nav).toHaveAttribute('data-scrolled', 'false');
    expect(await nav.evaluate((el) => getComputedStyle(el).position)).toBe('fixed');
    await jumpTo(page, 800);
    await expect(nav).toHaveAttribute('data-scrolled', 'true');
    expect(await nav.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(
      'rgba(0, 0, 0, 0)',
    );
  });

  test('the footer is the last thing on every page and reaches the bottom of the window', async ({
    page,
  }) => {
    // A tall window makes the legal pages "short": the footer must still sit at the very bottom.
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 1440, height: 2600 },
      { width: 375, height: 800 },
    ]) {
      await page.setViewportSize(viewport);
      for (const p of PAGES) {
        await page.goto(new URL(p, BRAND).href);
        await jumpTo(page, 'end');
        const { bottom, inner, last } = await page.evaluate(() => {
          const footer = document.querySelector('body > footer')!;
          return {
            bottom: Math.round(footer.getBoundingClientRect().bottom),
            inner: window.innerHeight,
            last: document.body.lastElementChild?.tagName.toLowerCase(),
          };
        });
        expect(bottom, `${p} at ${viewport.width} x ${viewport.height}`).toBe(inner);
        expect(['footer', 'script']).toContain(last);
      }
    }
  });

  test('legal pages carry the same navbar and footer', async ({ page }) => {
    for (const p of ['/privacy/', '/terms/']) {
      await page.goto(new URL(p, BRAND).href);
      await expect(page.locator('header.nav')).toBeVisible();
      await expect(page.getByRole('navigation', { name: 'Sections' })).toBeVisible();
      await expect(page.locator('body > footer .giant')).toHaveCount(1);
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    }
  });

  test('no horizontal scroll at 375, 768, 1440 and 1920 px, or at 200% text on a phone', async ({
    page,
  }) => {
    for (const width of [375, 768, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      for (const p of PAGES) {
        await page.goto(new URL(p, BRAND).href);
        const over = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(over, `${p} at ${width}`).toBeLessThanOrEqual(0);
      }
    }
    // 200% text: the browser's text size, as WCAG 1.4.4 means it.
    await page.setViewportSize({ width: 375, height: 800 });
    for (const p of PAGES) {
      await page.goto(new URL(p, BRAND).href);
      await page.evaluate(() => {
        document.documentElement.style.fontSize = '200%';
      });
      const over = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(over, `${p} at 200% text`).toBeLessThanOrEqual(0);
    }
  });
});

test.describe('the phone menu', () => {
  test.use({ viewport: { width: 375, height: 800 }, hasTouch: true, isMobile: true });

  test('opens a full-screen list of the anchors, closes with Escape or a link, and traps nothing', async ({
    page,
  }) => {
    await ready(page);
    const btn = page.getByRole('button', { name: 'Menu' });
    await expect(page.getByRole('navigation', { name: 'Sections' })).toBeHidden();
    await btn.click();
    await expect(page.getByRole('button', { name: 'Close menu' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    const overlay = page.locator('#overlay');
    await expect(overlay.getByRole('link')).toHaveCount(4);
    // The page behind it is out of the keyboard's reach.
    expect(await page.locator('main').evaluate((el) => el.hasAttribute('inert'))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(overlay).toHaveAttribute('data-open', 'false');
    await expect(btn).toBeFocused();
    expect(await page.locator('main').evaluate((el) => el.hasAttribute('inert'))).toBe(false);

    await btn.click();
    await overlay.getByRole('link', { name: 'Pricing' }).click();
    await expect(overlay).toHaveAttribute('data-open', 'false');
    await expect(page).toHaveURL(/#pricing$/);
  });
});

test.describe('keyboard', () => {
  test('the first stop is the skip link, then the navbar, with a visible focus ring', async ({
    page,
  }) => {
    await ready(page);
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
    for (const name of ['Offlead, back to top', 'How it works', 'Features', 'Privacy', 'Pricing']) {
      await page.keyboard.press('Tab');
      const focused = page.locator(':focus');
      await expect(focused).toHaveAccessibleName(name);
      expect(await focused.evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe('none');
    }
  });
});

test.describe('no email, honest examples', () => {
  test('there is no email address or mailto link on the brand page', async ({ page }) => {
    await ready(page);
    const text = await page.evaluate(() => document.documentElement.innerHTML);
    expect(text).not.toMatch(/mailto:/i);
    expect(text).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.]+/);
    expect(text).not.toMatch(/propaapps@/i);
  });

  test('the privacy policy still gives the contact address (UK GDPR Art. 13)', async ({ page }) => {
    await page.goto(new URL('/privacy/', BRAND).href);
    await expect(page.locator('main')).toContainText('propaapps@gmail.com');
  });

  test('screens and loops from test data say they are examples', async ({ page }) => {
    await ready(page);
    await expect(page.locator('.map-note')).toContainText('example 2.9 km loop');
    await expect(page.locator('.features')).toContainText(
      'The screens on this page show example data',
    );
    await expect(page.locator('.c-a .eg')).toContainText('not a real park');
    await expect(page.locator('.c-a .eg')).toContainText('estimate');
  });
});

test.describe('the Google Play slot', () => {
  test('is the official badge linking to the listing everywhere, now the listing is live', async ({
    page,
  }) => {
    await ready(page);
    // The navbar, the hero, the end, and the hidden shared-loop banner: every slot became a link.
    expect(await page.locator('[data-play]').count()).toBe(0);
    const badges = page.locator('a.play-badge');
    expect(await badges.count()).toBe(4);
    for (const badge of await badges.all()) {
      await expect(badge).toHaveAttribute(
        'href',
        'https://play.google.com/store/apps/details?id=app.offlead&referrer=utm_source%3Dsite',
      );
      await expect(badge.locator('img')).toHaveAttribute('alt', 'Get it on Google Play');
    }
    for (const img of await badges.locator('img').all()) {
      if (await img.isVisible()) {
        expect(await img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(646);
      }
    }
    await expect(page.getByText('Coming soon to Google Play')).toHaveCount(0);
  });

  test('carries MobileApplication structured data with the store URL', async ({ page }) => {
    await ready(page);
    const json = JSON.parse(
      (await page.locator('script[type="application/ld+json"]').textContent()) ?? '{}',
    ) as Record<string, unknown>;
    expect(json['@type']).toBe('MobileApplication');
    expect(json.name).toBe('Offlead');
    expect(json.installUrl).toBe('https://play.google.com/store/apps/details?id=app.offlead');
    expect(json.downloadUrl).toBe(json.installUrl);
  });

  test('the QR code, once live, is for people on a computer', async ({ browser }) => {
    const cases = [
      { name: 'a phone', mobile: true, width: 390, visible: false },
      { name: 'a tablet', mobile: true, width: 820, visible: false },
      { name: 'a laptop', mobile: false, width: 1024, visible: true },
      { name: 'a wide desktop', mobile: false, width: 1440, visible: true },
    ];
    for (const c of cases) {
      const context = await browser.newContext({
        viewport: { width: c.width, height: 900 },
        hasTouch: c.mobile,
        isMobile: c.mobile,
      });
      const page = await context.newPage();
      await ready(page);
      // What play.ts does when PLAY_LIVE is true.
      await page.evaluate(() => {
        for (const qr of document.querySelectorAll<HTMLElement>('[data-qr]')) qr.hidden = false;
      });
      const qr = page.locator('.finale .qr');
      if (c.visible) await expect(qr, c.name).toBeVisible();
      else await expect(qr, c.name).toBeHidden();
      await context.close();
    }
  });

  test('the shared-loop banner shows for a loop link and has its own Play slot', async ({
    page,
  }) => {
    await page.goto(`${BRAND}#/loop=abc`);
    const banner = page.locator('#loop-banner');
    await expect(banner).toBeVisible();
    await expect(banner).toContainText('Someone sent you a loop');
    await expect(banner.locator('a.play-badge')).toHaveAttribute('href', /play\.google\.com/);
    await page.goto(BRAND);
    await expect(page.locator('#loop-banner')).toBeHidden();
  });
});

test.describe('the 30-second film', () => {
  test('is a captioned video that downloads nothing until it is played', async ({ page }) => {
    const media: string[] = [];
    page.on('request', (r) => {
      if (/\.mp4(\?|$)/.test(r.url())) media.push(r.url());
    });
    await ready(page);
    const video = page.locator('#film video');
    await expect(video).toHaveAttribute('preload', 'none');
    await expect(video).toHaveAttribute('controls', '');
    await expect(video).toHaveAttribute('poster', /offlead-promo-poster.*\.webp$/);
    await expect(video.locator('source')).toHaveAttribute('type', 'video/mp4');
    await expect(video.locator('track[kind="captions"]')).toHaveAttribute('srclang', 'en');
    const vtt = await page.request.get(`${BRAND}promo/offlead-promo.en.vtt`);
    expect(vtt.status()).toBe(200);
    expect(await vtt.text()).toContain('WEBVTT');
    await page.locator('#film').scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    expect(media).toEqual([]);
  });
});

test.describe('content is never hidden waiting for a script or an animation', () => {
  test('with no JavaScript every section, heading and screen is there', async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto(BRAND);
    for (const heading of [
      'A walk that fits the time you have.',
      'Three taps to a better walk.',
      'Everything a dog walk needs.',
      'Share the walk, not where you live.',
      'Your walks stay on your phone.',
      'Free to download. One optional unlock.',
      'Off the lead: your questions.',
      'Free to download.',
    ]) {
      await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
    }
    const hidden = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('[data-reveal]')]
        .filter((el) => Number(getComputedStyle(el).opacity) < 0.8 || el.classList.contains('pre'))
        .map((el) => el.className),
    );
    expect(hidden).toEqual([]);
    // The hero shows its poster, with the poster's alt empty (it is decoration).
    await expect(page.locator('.hero .poster img')).toBeVisible();
    await context.close();
  });

  test('a jump straight to a section shows it within moments, not a blank screen', async ({
    page,
  }) => {
    await ready(page);
    for (const id of ['features', 'privacy', 'pricing']) {
      await page.evaluate((i) => {
        document.documentElement.style.scrollBehavior = 'auto';
        document.getElementById(i)!.scrollIntoView();
      }, id);
      await expect
        .poll(
          () =>
            page.evaluate(
              () =>
                [...document.querySelectorAll<HTMLElement>('[data-reveal]')]
                  .filter((el) => {
                    const r = el.getBoundingClientRect();
                    return r.top < innerHeight * 0.85 && r.bottom > 0;
                  })
                  .filter((el) => Number(getComputedStyle(el).opacity) < 0.99).length,
            ),
          { timeout: 5000 },
        )
        .toBe(0);
    }
  });
});

test.describe('light and dark', () => {
  for (const scheme of ['light', 'dark'] as const) {
    test(`${scheme}: the page, the poster and the finale follow the theme`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await ready(page);
      expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(
        scheme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(12, 20, 16)',
      );
      // The features field is `surface`, the privacy field is pine in both themes.
      const privacy = await page
        .locator('.privacy')
        .evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(privacy).toBe(scheme === 'light' ? 'rgb(12, 20, 16)' : 'rgb(7, 13, 10)');
      const poster = await page
        .locator('.hero .poster img')
        .evaluate((i: HTMLImageElement) => i.currentSrc);
      expect(poster).toMatch(/poster-desktop-(light|dark)/);
      expect(poster).toContain(scheme === 'dark' ? 'dark' : 'light');
    });
  }
});

test.describe('the living map', () => {
  test.slow();
  test.use({ viewport: { width: 1280, height: 720 } });

  test('runs in the hero and the final call, and the chips redraw the loop', async ({ page }) => {
    await force(page);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await ready(page);
    await expect(page.locator('.hero')).toHaveClass(/live/);
    await expect.poll(() => mapMode(page)).toBe('live');
    await expect(page.locator('.hero canvas')).toBeVisible();
    await expect(page.locator('.finale')).toHaveClass(/live/, { timeout: 30_000 });

    const route = page.locator('.hero path.route');
    const before = await route.getAttribute('d');
    const note = page.locator('.map-note [data-km]');
    await expect(note).toHaveText('2.9 km');
    await page.getByRole('button', { name: '60 min' }).click();
    await expect(page.getByRole('button', { name: '60 min' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByRole('button', { name: '40 min' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await expect(note).toHaveText('3.5 km');
    expect(await route.getAttribute('d')).not.toBe(before);
    await page.getByRole('button', { name: '20 min' }).click();
    await expect(note).toHaveText('1.4 km');
    // The chips work from the keyboard.
    await page.getByRole('button', { name: '40 min' }).focus();
    await page.keyboard.press('Enter');
    await expect(note).toHaveText('2.9 km');

    // Teemo walks the loop; the pause button stops everything.
    await expect(page.locator('.hero .walker')).toHaveCount(1);
    const pause = page.getByRole('button', { name: 'Pause motion' });
    await pause.click();
    await expect(page.getByRole('button', { name: 'Play motion' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(errors).toEqual([]);
  });

  test('is not a full-page canvas: nothing is behind the footer', async ({ page }) => {
    await force(page);
    await ready(page);
    for (const canvas of await page.locator('canvas').all()) {
      expect(await canvas.evaluate((c) => getComputedStyle(c).position)).toBe('absolute');
    }
    expect(await page.locator('body > canvas').count()).toBe(0);
  });

  test('reduced motion: the map is there but still, nothing reveals, the pause button says so', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await force(page);
    await ready(page);
    await expect.poll(() => mapMode(page)).toBe('still');
    await expect(page.locator('.hero')).toHaveClass(/live/);
    await expect(page.getByRole('button', { name: 'Play motion' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(await page.locator('.pre').count()).toBe(0);
    // A chip redraws the loop at once.
    await page.getByRole('button', { name: '60 min' }).click();
    await expect(page.locator('.map-note [data-km]')).toHaveText('3.5 km');
  });
});

test.describe('the poster is the fallback', () => {
  test.use({ viewport: { width: 1280, height: 720 } });

  /** The page loads, the hero shows its poster, the map code is never fetched, and nothing is dead. */
  async function expectPoster(page: Page, reason: string | RegExp) {
    const requests: string[] = [];
    page.on('request', (r) => requests.push(r.url()));
    await ready(page);
    await expect(page.locator('html')).toHaveAttribute('data-map', 'poster');
    await expect(page.locator('html')).toHaveAttribute('data-map-reason', reason);
    await expect(page.locator('.hero')).not.toHaveClass(/live/);
    await expect(page.locator('.hero .poster img')).toBeVisible();
    // Nothing that needs the map is shown: no chips, no pause button, no loop lines.
    await expect(page.locator('.hero .try')).toBeHidden();
    await expect(page.locator('.hero .motion-btn')).toBeHidden();
    await page.waitForTimeout(800);
    expect(requests.filter((u) => /hero-[\w-]+\.js|map-mask|park/.test(u))).toEqual([]);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.locator('.hero a.play-badge')).toBeVisible();
  }

  test('save-data', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'connection', { value: { saveData: true } });
    });
    await force(page); // even forced: save-data always wins
    await expectPoster(page, 'save-data');
  });

  test('no WebGL', async ({ page }) => {
    await page.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (
        this: HTMLCanvasElement,
        type: string,
        ...rest: unknown[]
      ) {
        if (/webgl/i.test(type)) return null;
        return (original as (...a: unknown[]) => unknown).call(this, type, ...rest);
      } as typeof original;
    });
    await force(page);
    await expectPoster(page, 'no-webgl');
  });

  test('a weak device (two cores)', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'hardwareConcurrency', { value: 2 });
    });
    await expectPoster(page, 'weak-cpu');
  });

  test('a software renderer (no GPU)', async ({ page }) => {
    // Headless Chromium here draws with SwiftShader, which is exactly the case.
    // A two-core CI runner reports weak-cpu first; a laptop reports the software renderer.
    await expectPoster(page, /^(software-renderer|weak-cpu)$/);
  });

  test('the map code failing to load keeps the poster', async ({ page }) => {
    await force(page);
    await page.route(/hero-[\w-]+\.js/, (route) => route.abort());
    await ready(page);
    await expect(page.locator('html')).toHaveAttribute('data-map-reason', 'load-failed', {
      timeout: 15_000,
    });
    await expect(page.locator('html')).toHaveAttribute('data-map', 'poster');
    await expect(page.locator('.hero')).not.toHaveClass(/live/);
    await expect(page.locator('.hero .poster img')).toBeVisible();
  });
});

test.describe('the strict CSP', () => {
  test('no inline style or script in the HTML, and the page runs under the real CSP header', async ({
    page,
  }) => {
    const headers = readFileSync(
      path.resolve(import.meta.dirname, '../dist-site/_headers'),
      'utf8',
    );
    const csp = /Content-Security-Policy:\s*(.+)/.exec(headers)?.[1]?.trim();
    expect(csp, 'dist-site/_headers has a CSP').toBeTruthy();
    for (const p of PAGES) {
      const html = await (await page.request.get(new URL(p, BRAND).href)).text();
      expect(html, `${p}: inline style attribute`).not.toMatch(/\sstyle=/);
      expect(html, `${p}: <style>`).not.toMatch(/<style[\s>]/);
      expect(html, `${p}: inline script`).not.toMatch(
        /<script(?![^>]*\bsrc=)(?![^>]*ld\+json)[^>]*>/,
      );
    }
    // Serve every page with the real header and watch for violations.
    await page.route('**/*', async (route) => {
      if (route.request().resourceType() !== 'document') return route.continue();
      const response = await route.fetch();
      await route.fulfill({
        response,
        headers: { ...response.headers(), 'content-security-policy': csp! },
      });
    });
    const violations: string[] = [];
    page.on('console', (m) => {
      if (/Content Security Policy|violat/i.test(m.text())) violations.push(m.text());
    });
    await force(page);
    for (const p of PAGES) {
      await page.goto(new URL(p, BRAND).href);
      await page.waitForTimeout(p === '/' ? 3000 : 500);
      if (p === '/') {
        await expect.poll(() => mapMode(page)).toBe('live');
        await expect(page.locator('.hero')).toHaveClass(/live/);
        await jumpTo(page, 2000);
      }
    }
    expect(violations).toEqual([]);
  });

  test('every request is to the site itself', async ({ page }) => {
    await force(page);
    const foreign: string[] = [];
    page.on('request', (r) => {
      const url = new URL(r.url());
      if (!['localhost', '127.0.0.1'].includes(url.hostname) && url.protocol.startsWith('http'))
        foreign.push(r.url());
    });
    await ready(page);
    await jumpTo(page, 'end');
    await page.waitForTimeout(500);
    expect(foreign).toEqual([]);
  });
});

test.describe('accessibility', () => {
  test.slow();
  test.use({ viewport: { width: 1280, height: 800 } });

  /** axe measures colours as drawn, so let the reveals finish first (contrast is judged at rest). */
  const axe = async (page: Page, label: string) => {
    await page.evaluate(() => {
      for (const el of document.querySelectorAll('.pre')) el.classList.remove('pre');
    });
    await page.waitForTimeout(1100);
    const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
    expect(results.violations, label).toEqual([]);
  };

  // One test each: a software-rendered map on a two-core runner is slow, and a long loop timed out.
  for (const scheme of ['light', 'dark'] as const) {
    test(`axe is clean on the brand page with the live map, ${scheme}: the top and every section`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'no-preference' });
      await force(page);
      await ready(page);
      await expect(page.locator('.hero')).toHaveClass(/live/);
      await axe(page, `${scheme} live, top`);
      for (const id of ['how', 'features', 'share', 'privacy', 'pricing', 'faq', 'get']) {
        await page.evaluate((i) => {
          document.documentElement.style.scrollBehavior = 'auto';
          document.getElementById(i)!.scrollIntoView();
        }, id);
        await page.waitForTimeout(500);
        await axe(page, `${scheme} live, #${id}`);
      }
    });

    test(`axe is clean on the brand page with reduced motion (the map still), ${scheme}`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await force(page);
      await ready(page);
      await axe(page, `${scheme} reduced motion`);
    });
  }

  test('axe is clean on the poster page (no WebGL) and on the legal pages, in light and dark', async ({
    page,
  }) => {
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'connection', { value: { saveData: true } });
      });
      await ready(page);
      await axe(page, `${scheme} poster`);
      for (const p of ['/privacy/', '/terms/']) {
        await page.goto(new URL(p, BRAND).href);
        await axe(page, `${scheme} ${p}`);
      }
    }
  });

  test('axe is clean with the phone menu open', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await ready(page);
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.waitForTimeout(600);
    await axe(page, 'menu open');
  });
});

test.describe('the pages respond', () => {
  for (const p of PAGES) {
    test(`${p} is 200`, async ({ request }) => {
      expect((await request.get(new URL(p, BRAND).href)).status()).toBe(200);
    });
  }
});
