import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contentSecurityPolicy } from '../security/securityHeaders';

// vitest runs from apps/web
const web = (p: string) => resolve(process.cwd(), p);
const repo = (p: string) => resolve(process.cwd(), '../..', p);
const read = (p: string) => readFileSync(p, 'utf8');
const res = (p: string) => web(`android/app/src/main/res/${p}`);

/** Width and height from a PNG's IHDR chunk. */
function pngSize(file: string): { width: number; height: number } {
  const buf = readFileSync(file);
  expect(buf.subarray(1, 4).toString('ascii'), `${file} is a PNG`).toBe('PNG');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

const PAGES = ['index.html', 'landing/index.html', 'privacy/index.html', 'terms/index.html'];

describe('web icons', () => {
  it.each(PAGES)('%s links the favicon, apple-touch icon, manifest and theme colours', (page) => {
    const html = read(web(page));
    expect(html).toContain('<link rel="icon" href="/favicon.svg" type="image/svg+xml" />');
    expect(html).toContain('<link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48" />');
    expect(html).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png" />');
    // The legal pages are part of the brand build, which has no manifest.
    if (!page.startsWith('privacy/') && !page.startsWith('terms/')) {
      expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
    }
    expect(html).toContain(
      'name="theme-color" content="#FFFFFF" media="(prefers-color-scheme: light)"',
    );
    expect(html).toContain(
      'name="theme-color" content="#0C1410" media="(prefers-color-scheme: dark)"',
    );
  });

  it('every linked file exists in public/ (so /favicon.ico is not a 404)', () => {
    for (const file of [
      'favicon.svg',
      'favicon.ico',
      'apple-touch-icon.png',
      'manifest.webmanifest',
    ]) {
      expect(existsSync(web(`public/${file}`)), file).toBe(true);
    }
  });

  it('favicon.ico holds 16, 32 and 48 px images', () => {
    const ico = readFileSync(web('public/favicon.ico'));
    expect(ico.readUInt16LE(2)).toBe(1); // an icon, not a cursor
    const count = ico.readUInt16LE(4);
    const sizes = Array.from({ length: count }, (_, i) => ico[6 + 16 * i]);
    expect(sizes).toEqual([16, 32, 48]);
  });

  it('favicon.svg is a plain image: no script, no external reference', () => {
    const svg = read(web('public/favicon.svg'));
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).not.toMatch(/<script|<image|href=|url\(|@import/i);
  });

  it('apple-touch-icon is 180 px', () => {
    expect(pngSize(web('public/apple-touch-icon.png'))).toEqual({ width: 180, height: 180 });
  });

  describe('manifest', () => {
    const manifest = JSON.parse(read(web('public/manifest.webmanifest'))) as {
      name: string;
      short_name: string;
      start_url: string;
      display: string;
      theme_color: string;
      background_color: string;
      icons: { src: string; sizes: string; type: string; purpose: string }[];
    };

    it('names the app and starts it standalone', () => {
      expect(manifest.name).toBe('Offlead');
      expect(manifest.short_name).toBe('Offlead');
      expect(manifest.start_url).toBe('/');
      expect(manifest.display).toBe('standalone');
      expect(manifest.theme_color).toBe('#FFFFFF');
    });

    it('lists 192 and 512 icons, and maskable ones, that exist at the size they claim', () => {
      for (const purpose of ['any', 'maskable']) {
        for (const size of [192, 512]) {
          const icon = manifest.icons.find(
            (i) => i.purpose === purpose && i.sizes === `${size}x${size}`,
          );
          expect(icon, `${purpose} ${size}`).toBeDefined();
          expect(icon?.type).toBe('image/png');
          expect(pngSize(web(`public${icon?.src}`))).toEqual({ width: size, height: size });
        }
      }
      for (const icon of manifest.icons) {
        expect(existsSync(web(`public${icon.src}`)), icon.src).toBe(true);
        expect(icon.src.startsWith('/')).toBe(true);
      }
    });

    it('is allowed by the CSP: icons and the manifest are same-origin', () => {
      const csp = contentSecurityPolicy({ scriptHashes: [] });
      expect(csp).toContain("manifest-src 'self'");
      expect(csp).toMatch(/img-src 'self'/);
    });
  });
});

describe('Android icons', () => {
  const adaptive = ['mipmap-anydpi-v26/ic_launcher.xml', 'mipmap-anydpi-v26/ic_launcher_round.xml'];

  it.each(adaptive)('%s has a background colour, a foreground and a monochrome layer', (file) => {
    const xml = read(res(file));
    expect(xml).toContain('<background android:drawable="@color/ic_launcher_background" />');
    expect(xml).toContain('<foreground android:drawable="@drawable/ic_launcher_foreground" />');
    expect(xml).toContain('<monochrome android:drawable="@drawable/ic_launcher_monochrome" />');
    expect(existsSync(res('drawable/ic_launcher_foreground.xml'))).toBe(true);
    expect(existsSync(res('drawable/ic_launcher_monochrome.xml'))).toBe(true);
  });

  it('the adaptive background is the DESIGN.md pine', () => {
    expect(read(res('values/ic_launcher_background.xml'))).toContain('#14532D');
  });

  it('the adaptive layers are 108dp vectors with no clip paths (they draw without anti-aliasing)', () => {
    for (const name of ['ic_launcher_foreground', 'ic_launcher_monochrome', 'ic_splash']) {
      const xml = read(res(`drawable/${name}.xml`));
      expect(xml).not.toContain('clip-path');
      expect(xml).toMatch(/android:viewportWidth="(108|288)"/);
    }
  });

  it('has legacy square and round icons at every density, at the right size', () => {
    const sizes = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
    for (const [density, size] of Object.entries(sizes)) {
      for (const name of ['ic_launcher', 'ic_launcher_round']) {
        expect(pngSize(res(`mipmap-${density}/${name}.png`)), `${density} ${name}`).toEqual({
          width: size,
          height: size,
        });
      }
    }
  });

  it('no Capacitor default icon or splash is left behind', () => {
    const files = readdirSync(res('.')).flatMap((dir) =>
      statSync(res(dir)).isDirectory() ? readdirSync(res(dir)).map((f) => `${dir}/${f}`) : [],
    );
    expect(files.filter((f) => /splash\.png$|ic_launcher_foreground\.png$/.test(f))).toEqual([]);
    expect(files).not.toContain('drawable/ic_launcher_background.xml');
  });

  it('the launch theme is a splash screen in brand colours, light and dark', () => {
    const styles = read(res('values/styles.xml'));
    expect(styles).toContain('name="windowSplashScreenBackground">@color/ol_splash_background<');
    expect(styles).toContain('name="windowSplashScreenAnimatedIcon">@drawable/ic_splash<');
    expect(existsSync(res('drawable/ic_splash.xml'))).toBe(true);
    expect(read(res('values/ol_colors.xml'))).toContain('name="ol_splash_background">#14532D<');
    expect(read(res('values-night/ol_colors.xml'))).toContain(
      'name="ol_splash_background">#0C1410<',
    );
  });
});

describe('Play assets', () => {
  it('the hi-res icon is 512 x 512 and under 1 MB', () => {
    const file = repo('docs/play-assets/play-icon-512.png');
    expect(pngSize(file)).toEqual({ width: 512, height: 512 });
    expect(statSync(file).size).toBeLessThan(1024 * 1024);
  });

  it('the feature graphic is 1024 x 500', () => {
    const file = repo('docs/play-assets/feature-graphic-1024x500.png');
    expect(pngSize(file)).toEqual({ width: 1024, height: 500 });
    expect(statSync(file).size).toBeLessThan(1024 * 1024);
  });

  it('the release guide points at both', () => {
    const guide = read(repo('docs/play-release.md'));
    expect(guide).toContain('play-assets/play-icon-512.png');
    expect(guide).toContain('play-assets/feature-graphic-1024x500.png');
  });
});
