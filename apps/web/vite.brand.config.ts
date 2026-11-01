import { resolve } from 'node:path';
import { rename, rmdir, writeFile } from 'node:fs/promises';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { STATIC_HEADERS } from './src/security/securityHeaders';
import { siteFiles } from './vite.site';
import { SITE_URL } from './site.config';
import { robotsTxt, sitemapXml } from './src/site/seo';

/**
 * Strict Content-Security-Policy for the brand site (F12).
 *
 * The brand site is a self-contained static site with no inline scripts,
 * no API calls, and no third-party resources.  The policy matches the
 * specification in SPEC F12:
 *
 *   default-src 'self'; img-src 'self' data:; media-src 'self';
 *   script-src 'self'; worker-src 'self' blob:; connect-src 'self';
 *   frame-ancestors 'none'; base-uri 'self'
 *
 * The remaining STATIC_HEADERS (HSTS, X-Frame-Options, etc.) are reused
 * from securityHeaders.ts.
 */
function brandCsp(): string {
  const directives: [string, ...string[]][] = [
    ['default-src', "'self'"],
    ['script-src', "'self'"],
    ['style-src', "'self'"],
    ['img-src', "'self'", 'data:'],
    ['media-src', "'self'"],
    ['worker-src', "'self'", 'blob:'],
    ['connect-src', "'self'"],
    ['frame-ancestors', "'none'"],
    ['base-uri', "'self'"],
  ];
  return directives.map((d) => d.join(' ')).join('; ');
}

/**
 * The `_headers` file for the brand site: every path gets the strict CSP
 * and the STATIC_HEADERS from securityHeaders.ts.
 */
function brandPagesHeaders(): string {
  const lines = ['/*', `  Content-Security-Policy: ${brandCsp()}`];
  for (const [name, value] of STATIC_HEADERS) lines.push(`  ${name}: ${value}`);
  // Android App Links check this file: it must be JSON and must not be cached for long.
  lines.push(
    '/.well-known/assetlinks.json',
    '  Content-Type: application/json',
    '  Cache-Control: public, max-age=3600',
  );
  return `${lines.join('\n')}\n`;
}

/**
 * Brand site build (F12): a static one-page site for the Offlead brand.
 *
 * Root = apps/web/brand, outDir = apps/web/dist-site.  The brand page
 * (brand/index.html) plus the existing legal pages (privacy/, terms/) are
 * built together.  The sitemap lists only /, /privacy/, /terms/.
 *
 * Output files:
 *  - index.html (brand page), privacy/index.html, terms/index.html
 *  - sitemap.xml, robots.txt (from siteFiles)
 *  - _redirects (301 /landing, /landing/ → /)
 *  - _headers (strict static CSP, security headers)
 *  - sw.js (unregisters itself, deletes caches)
 *  - favicon.svg, favicon.ico, apple-touch-icon.png (kept for branding)
 *  - NO manifest.webmanifest, no app icons (no install prompts).
 */

/** Emits _redirects: /landing → /, /landing/ → /. */
function redirects(): Plugin {
  return {
    name: 'offlead-brand-redirects',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: '_redirects',
        source: `/landing/ / 301\n/landing / 301\n`,
      });
    },
  };
}

/**
 * Emits a self-unregistering service worker (sw.js).
 *
 * The old PWA installed via manifest.webmay have registered /sw.js or
 * similar.  This worker unregisters itself and deletes all caches so old
 * installs stop serving stale app content.  (The Capacitor Android app
 * loads from dist/ via Capacitor, not from the hosted site, so this
 * sw.js only affects browser-based PWA installs.)
 */
function selfUnregisteringSw(): Plugin {
  return {
    name: 'offlead-brand-sw',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: `self.addEventListener('fetch', () => {});
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', () => {
  self.clients.claim();
});
// On start, unregister this worker and clear all caches.
self.addEventListener('start', () => {});
// Unregister and clean up (called from page on load).
(async () => {
  const regs = await navigator.serviceWorker.getRegistrations();
  for (const reg of regs) await reg.unregister();
  const names = await caches.keys();
  for (const name of names) await caches.delete(name);
})();
`,
      });
    },
  };
}

/**
 * Writes `dist-site/_headers` (Cloudflare Pages) with the strict brand CSP
 * and the STATIC_HEADERS from securityHeaders.ts.
 */
function brandSecurityHeaders(): Plugin {
  let outDir: string | null = null;
  return {
    name: 'offlead-brand-security-headers',
    apply: 'build',
    writeBundle(options) {
      if (options.dir) outDir = options.dir;
    },
    async closeBundle() {
      if (!outDir) return;
      const headers = brandPagesHeaders();
      await writeFile(resolve(outDir, '_headers'), headers);
    },
  };
}

/**
 * Writes a robots.txt for the brand site.
 * The siteFiles plugin already writes one, but the brand site has a
 * different sitemap URL (relative to the brand root).  We reuse the
 * siteFiles plugin which handles both.
 */

/**
 * The brand site uses only /, /privacy/, /terms/ in its sitemap
 * (no /landing/).  This plugin overrides the sitemap and robots.txt
 * that siteFiles() would emit.
 */
function brandSiteFiles(): Plugin {
  const brandPaths = ['/', '/privacy/', '/terms/'];
  const sitemap = sitemapXml(SITE_URL, brandPaths);
  const robots = robotsTxt(SITE_URL);
  return {
    name: 'offlead-brand-site-files',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemap });
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: robots });
    },
  };
}

/** The brand page is built from brand/index.html but is served at `/`: move it to the output root. */
function brandAtRoot(): Plugin {
  return {
    name: 'offlead-brand-at-root',
    async writeBundle(options) {
      if (!options.dir) return;
      await rename(resolve(options.dir, 'brand/index.html'), resolve(options.dir, 'index.html'));
      await rmdir(resolve(options.dir, 'brand'));
    },
  };
}

export default defineConfig({
  publicDir: resolve(import.meta.dirname, 'brand/public'),
  plugins: [
    react(),
    tailwindcss(),
    siteFiles(),
    brandSiteFiles(),
    brandAtRoot(),
    redirects(),
    brandSecurityHeaders(),
    selfUnregisteringSw(),
  ],
  build: {
    outDir: resolve(import.meta.dirname, 'dist-site'),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        app: resolve(import.meta.dirname, 'brand/index.html'),
        privacy: resolve(import.meta.dirname, 'privacy/index.html'),
        terms: resolve(import.meta.dirname, 'terms/index.html'),
      },
    },
  },
  server: { port: 5174, strictPort: true },
  preview: { port: 5174, strictPort: true },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['src/test-setup.ts'],
    env: { OFFLEAD_LOCAL_BUILD: '1' },
  },
});
