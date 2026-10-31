import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { loadEnv, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { productionBuildChecks } from './src/security/buildChecks';
import { inlineScripts, pagesHeaders, scriptHash } from './src/security/securityHeaders';
import { postcodeData } from './vite.postcodes';
import { siteFiles } from './vite.site';

const port = Number(process.env.PORT ?? 5173);

/**
 * Writes `dist/_headers` (Cloudflare Pages) with the Content-Security-Policy
 * and the other security headers, after the bundle is written, so the inline
 * script in the built index.html is hashed exactly as shipped (T31).
 */
function securityHeaders(): Plugin {
  let env: Record<string, string> = {};
  return {
    name: 'offlead-security-headers',
    apply: 'build',
    configResolved(config) {
      env = loadEnv(
        config.mode,
        typeof config.envDir === 'string' ? config.envDir : config.root,
        'VITE_',
      );
    },
    async writeBundle(options) {
      const dir = options.dir;
      if (!dir) return;
      const html = await readFile(join(dir, 'index.html'), 'utf8').catch(() => null);
      if (html === null) return;
      const scriptHashes = await Promise.all(inlineScripts(html).map(scriptHash));
      if (!env.VITE_API_BASE?.startsWith('https://')) {
        // Fine for local and CI builds; a Pages deploy must set an https Worker URL.
        this.warn('VITE_API_BASE is not an https URL: the CSP allows the local dev Worker only.');
      }
      await writeFile(
        join(dir, '_headers'),
        pagesHeaders({
          apiBase: env.VITE_API_BASE,
          scriptHashes,
        }),
      );
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    siteFiles(),
    postcodeData(),
    securityHeaders(),
    productionBuildChecks(),
  ],
  // The app is index.html; the landing and legal pages are plain static entries (vite.site.ts).
  build: {
    rollupOptions: {
      input: {
        app: resolve(import.meta.dirname, 'index.html'),
        landing: resolve(import.meta.dirname, 'landing/index.html'),
        privacy: resolve(import.meta.dirname, 'privacy/index.html'),
        terms: resolve(import.meta.dirname, 'terms/index.html'),
      },
    },
  },
  server: { port, strictPort: true },
  preview: { port, strictPort: true },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}', 'brand/**/*.test.ts'],
    setupFiles: ['src/test-setup.ts'],
    // Tests that run a real `vite build` (bundle budget, dev pages) read the output, not
    // deploy it, so they skip the production API base check (src/security/buildChecks.ts).
    env: { OFFLEAD_LOCAL_BUILD: '1' },
  },
});
