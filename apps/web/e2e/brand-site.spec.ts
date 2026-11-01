// The brand site (offlead.uk, X2): built and served as it ships (see `webServer` in
// playwright.config.ts). It checks what the owner asked for: beats readable the moment they
// scroll in, real light and dark, the QR code beyond wide desktops, the Play slot, and the 3D
// hero with its static fallbacks (reduced motion, no WebGL, save-data, weak device).
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type TestInfo } from '@playwright/test';

const BRAND = 'http://localhost:5174/';

test.skip(({ browserName }) => browserName !== 'chromium', 'WebGL and WebP: Chromium only');

/** Chromium renders WebGL in software on a runner (SwiftShader); these flags keep it available. */
const GL_ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
test.use({ launchOptions: { args: GL_ARGS } });

/** Run the 3D scene even on a software renderer (it skips only the weak-device checks). */
const force3d = (page: Page) =>
  page.addInitScript(() => {
    (window as unknown as { __offleadForce3d: boolean }).__offleadForce3d = true;
  });

/**
 * The two 3D tests that take screenshots of the animating scene: on a 2-vCPU runner the software
 * renderer (SwiftShader) needs over a minute for them at 1280 x 800 (CI run 41310480816: both hit the
 * 60 s limit, while they take 5 to 7 s on a laptop). A short viewport makes each frame cheaper, and the
 * limit is raised; the sky and the camera do not depend on the size.
 */
async function lightenForSoftwareGl(page: Page, testInfo: TestInfo): Promise<void> {
  testInfo.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 360 });
}

/** The mean colour of the page-sized screenshot's top strip (the sky), as [r, g, b]. */
async function topStripColour(page: Page): Promise<[number, number, number]> {
  const b64 = (await page.screenshot()).toString('base64');
  return page.evaluate(async (data) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    // A strip across the top, beside the navigation (which is on a panel).
    const h = Math.max(4, Math.floor(c.height * 0.04));
    const px = ctx.getImageData(0, 0, 8, h).data;
    let r = 0;
    let g = 0;
    let b = 0;
    for (let i = 0; i < px.length; i += 4) {
      r += px[i]!;
      g += px[i + 1]!;
      b += px[i + 2]!;
    }
    const n = px.length / 4;
    return [r / n, g / n, b / n] as [number, number, number];
  }, b64);
}

/** A screenshot of the canvas alone (the page's content hidden), as a string to compare. */
async function sceneFrame(page: Page): Promise<string> {
  await page.addStyleTag({ content: '.brand-content{visibility:hidden !important}' });
  return (await page.screenshot()).toString('base64');
}

async function scrollTo(page: Page, fraction: number): Promise<void> {
  await page.evaluate((f) => {
    window.scrollTo(0, (document.documentElement.scrollHeight - innerHeight) * f);
  }, fraction);
}

test.describe('beats are readable as soon as they are on screen', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('nothing is hidden at load, nor after a jump to the end', async ({ page }) => {
    await page.goto(BRAND);
    await expect(page.locator('html')).toHaveClass(/js-on/);
    const beats = page.locator('[data-beat]');
    expect(await beats.count()).toBe(8);

    // Straight after a jump, before any entrance animation has had time to run.
    for (const f of [1, 0.5, 0.2]) {
      await scrollTo(page, f);
      const hidden = await page.evaluate(() => {
        const bad: string[] = [];
        for (const el of document.querySelectorAll<HTMLElement>('[data-beat]')) {
          const rect = el.getBoundingClientRect();
          if (rect.bottom < 0 || rect.top > innerHeight) continue;
          for (const part of [el, ...el.querySelectorAll<HTMLElement>('h2, p, .phone-frame')]) {
            const s = getComputedStyle(part);
            if (Number(s.opacity) < 1 || s.visibility !== 'visible')
              bad.push(`${el.id} ${part.tagName}: opacity ${s.opacity}`);
          }
        }
        return bad;
      });
      expect(hidden, `at ${f * 100}%`).toEqual([]);
    }
  });
});

test.describe('light and dark', () => {
  for (const scheme of ['light', 'dark'] as const) {
    test(`${scheme}: the page, the phone screens and the phone body follow the theme`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto(BRAND);
      const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      expect(bg).toBe(scheme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(12, 20, 16)');
      // The phone is a dark device in both themes.
      const body = await page
        .locator('.hero-phone')
        .evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(body).toBe('rgb(12, 20, 16)');
    });
  }
});

test('the hero phone shows the dark capture in the dark theme, not the light one', async ({
  page,
}) => {
  const heroSrc = () =>
    page.locator('.hero-phone img').evaluate((i: HTMLImageElement) => i.currentSrc);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto(BRAND);
  const light = await heroSrc();
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(heroSrc).not.toBe(light);
  // The files are hashed in the build; the dark one is a different, real capture.
  expect(await heroSrc()).toMatch(/05-loops-.*\.webp$/);
});

test.describe('the Google Play slot', () => {
  test('is a plain "coming soon" until the listing is live: no Play link anywhere', async ({
    page,
  }) => {
    await page.goto(BRAND);
    await expect(page.locator('#hero-play-btn')).toHaveText('Coming soon to Google Play');
    expect(await page.locator('a[href*="play.google.com"]').count()).toBe(0);
    // The QR code is there but hidden, so nothing points at a listing that does not exist.
    for (const qr of await page.locator('[data-qr]').all()) await expect(qr).toBeHidden();
  });

  test('carries MobileApplication structured data without a store URL', async ({ page }) => {
    await page.goto(BRAND);
    const json = JSON.parse(
      (await page.locator('script[type="application/ld+json"]').textContent()) ?? '{}',
    ) as Record<string, unknown>;
    expect(json['@type']).toBe('MobileApplication');
    expect(json.name).toBe('Offlead');
    expect(JSON.stringify(json)).not.toContain('play.google.com');
  });
});

test.describe('the QR code, once the listing is live, beyond wide desktops', () => {
  // The code is hidden until PLAY_LIVE; this reveals it as play.ts will.
  const reveal = (page: Page) =>
    page.evaluate(() => {
      for (const qr of document.querySelectorAll<HTMLElement>('[data-qr]')) qr.hidden = false;
      // The end section stays out of the page until it has a link (play.ts adds it).
      document.querySelector('.final-cta')!.append(document.createElement('a'));
    });

  const cases = [
    { name: 'a phone (touch, 390 px)', mobile: true, width: 390, visible: false },
    { name: 'a tablet (touch, 820 px)', mobile: true, width: 820, visible: true },
    { name: 'a narrow desktop window (mouse, 640 px)', mobile: false, width: 640, visible: true },
    { name: 'a wide desktop (1440 px)', mobile: false, width: 1440, visible: true },
  ];
  for (const c of cases) {
    test(`${c.name}: ${c.visible ? 'shown' : 'hidden (the button is enough)'}`, async ({
      browser,
    }) => {
      const context = await browser.newContext({
        viewport: { width: c.width, height: 900 },
        hasTouch: c.mobile,
        isMobile: c.mobile,
      });
      const page = await context.newPage();
      await page.goto(BRAND);
      await reveal(page);
      const qrs = page.locator('[data-qr]');
      expect(await qrs.count()).toBe(2); // the hero and the end
      for (const qr of await qrs.all()) {
        if (c.visible) await expect(qr).toBeVisible();
        else await expect(qr).toBeHidden();
      }
      await context.close();
    });
  }
});

test.describe('the 3D hero', () => {
  test.use({
    viewport: { width: 1280, height: 800 },
  });

  test('runs, has a sky that is not white, and the camera follows the scroll', async ({
    page,
  }, testInfo) => {
    await lightenForSoftwareGl(page, testInfo);
    await force3d(page);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(BRAND);
    await expect(page.locator('html')).toHaveClass(/has-3d/);
    await expect(page.locator('#scene')).toBeVisible();
    await page.waitForTimeout(1500);

    const sky = await topStripColour(page);
    // Not white, and blue-ish: the light sky is #BFE3F2.
    expect(sky[2]).toBeGreaterThan(sky[0] + 10);
    expect(Math.min(...sky)).toBeLessThan(235);

    // Two different scroll positions render two different frames (canvas alone).
    const top = await sceneFrame(page);
    await page.addStyleTag({ content: '.brand-content{visibility:visible !important}' });
    await scrollTo(page, 0.55);
    await page.waitForTimeout(2500);
    const middle = await sceneFrame(page);
    expect(middle).not.toBe(top);
    expect(errors).toEqual([]);
  });

  test('dark: a dusk sky, darker than the light one', async ({ page }, testInfo) => {
    await lightenForSoftwareGl(page, testInfo);
    await force3d(page);
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto(BRAND);
    await expect(page.locator('html')).toHaveClass(/has-3d/);
    await page.waitForTimeout(1200);
    const light = await topStripColour(page);
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForTimeout(1200);
    const dark = await topStripColour(page);
    const luma = (c: number[]) => c[0]! * 0.2126 + c[1]! * 0.7152 + c[2]! * 0.0722;
    expect(luma(dark)).toBeLessThan(luma(light) - 60);
  });

  test('the words stay readable over it: the hero and beats sit on near-opaque panels', async ({
    page,
  }) => {
    await force3d(page);
    await page.goto(BRAND);
    await expect(page.locator('html')).toHaveClass(/has-3d/);
    for (const sel of ['.hero-copy', '.beat-section >> nth=0 >> div >> nth=0']) {
      const alpha = await page
        .locator(sel)
        .first()
        .evaluate((el) => {
          const m = /color\(srgb [\d. ]+\/ ([\d.]+)\)|rgba\([^)]*,\s*([\d.]+)\)/.exec(
            getComputedStyle(el).backgroundColor,
          );
          return m ? Number(m[1] ?? m[2]) : 1;
        });
      expect(alpha, sel).toBeGreaterThanOrEqual(0.88);
    }
  });
});

test.describe('the static page is the fallback', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  /** The page loads, shows no 3D, never fetches the scene chunk, and every beat is real HTML. */
  async function expectStatic(page: Page, reason: string): Promise<void> {
    const requests: string[] = [];
    page.on('request', (r) => requests.push(r.url()));
    await page.goto(BRAND);
    await expect(page.locator('html')).toHaveAttribute('data-scene', reason);
    await expect(page.locator('html')).not.toHaveClass(/has-3d/);
    await expect(page.locator('#scene')).toBeHidden();
    expect(requests.filter((u) => /scene-[\w-]+\.js/.test(u))).toEqual([]);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await page.getByRole('heading', { level: 2 }).count()).toBeGreaterThanOrEqual(8);
    // The words are not on a panel: the plain page (the layout is the same, so nothing moves).
    const panel = await page
      .locator('.hero-copy')
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(panel).toBe('rgba(0, 0, 0, 0)');
  }

  test('reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await force3d(page); // even forced: reduced motion always wins
    await expectStatic(page, 'reduced-motion');
  });

  test('save-data', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'connection', { value: { saveData: true } });
    });
    await force3d(page);
    await expectStatic(page, 'save-data');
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
    await force3d(page);
    await expectStatic(page, 'no-webgl');
  });

  test('a weak device (two cores)', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'hardwareConcurrency', { value: 2 });
    });
    await expectStatic(page, 'weak-cpu');
  });

  test('a device that cannot hold the frame rate drops 3D by itself', async ({ page }) => {
    await force3d(page);
    // Forced runs skip the frame test, so make the scene think the frames are slow: a busy
    // main thread. Without the force flag the frame test is the only thing deciding.
    await page.addInitScript(() => {
      (window as unknown as { __offleadForce3d: boolean }).__offleadForce3d = false;
      Object.defineProperty(navigator, 'hardwareConcurrency', { value: 8 });
      // Report a real GPU name so only the frame test can fall back.
      const original = WebGLRenderingContext.prototype.getParameter;
      WebGLRenderingContext.prototype.getParameter = function (p: number) {
        return p === 0x9246 ? 'Mali-G52' : original.call(this, p);
      };
      const original2 = WebGL2RenderingContext.prototype.getParameter;
      WebGL2RenderingContext.prototype.getParameter = function (p: number) {
        return p === 0x9246 ? 'Mali-G52' : original2.call(this, p);
      };
      // Every frame costs 40 ms of main-thread time.
      const raf = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (cb) =>
        raf((t) => {
          const end = performance.now() + 40;
          while (performance.now() < end) {
            /* busy */
          }
          cb(t);
        });
    });
    await page.goto(BRAND);
    const heroBox = () =>
      page.locator('.hero-copy, .hero > .phone-frame').evaluateAll((els) =>
        els.map((el) => {
          const r = el.getBoundingClientRect();
          return [r.x, r.y + window.scrollY, r.width, r.height].map(Math.round);
        }),
      );
    await expect(page.locator('html')).toHaveClass(/has-3d/);
    const before = await heroBox();
    await expect(page.locator('html')).toHaveClass(/no-3d/, { timeout: 30_000 });
    // The fallback must not move the hero (layout shift): the words and the phone stay put.
    expect(await heroBox()).toEqual(before);
    await expect(page.locator('html')).not.toHaveClass(/has-3d/);
    await expect(page.locator('#scene')).toBeHidden();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });
});

test.describe('privacy: nothing leaves the site', () => {
  test('every request is to the site itself', async ({ page }) => {
    await force3d(page);
    const foreign: string[] = [];
    page.on('request', (r) => {
      const url = new URL(r.url());
      if (!['localhost', '127.0.0.1'].includes(url.hostname) && url.protocol.startsWith('http'))
        foreign.push(r.url());
    });
    await page.goto(BRAND);
    await scrollTo(page, 1);
    await page.waitForTimeout(500);
    expect(foreign).toEqual([]);
  });
});

test.describe('the other pages respond', () => {
  for (const path of ['/', '/privacy/', '/terms/']) {
    test(`${path} is 200`, async ({ request }) => {
      const res = await request.get(new URL(path, BRAND).href);
      expect(res.status()).toBe(200);
    });
  }
});

test.describe('accessibility', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  // One test for the four states: each costs a page load and an axe run.
  test('axe is clean on the static page and over the 3D scene, in light and dark', async ({
    page,
  }) => {
    for (const scheme of ['light', 'dark'] as const) {
      for (const motion of ['reduce', 'no-preference'] as const) {
        await page.emulateMedia({ colorScheme: scheme, reducedMotion: motion });
        await force3d(page);
        await page.goto(BRAND);
        if (motion === 'no-preference') await expect(page.locator('html')).toHaveClass(/has-3d/);
        await scrollTo(page, 0.4);
        await page.waitForTimeout(600);
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
          .analyze();
        expect(results.violations, `${scheme} ${motion}`).toEqual([]);
      }
    }
  });
});
