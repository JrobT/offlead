import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LANDING_PATH, LEGAL_PATHS, PUBLIC_PATHS, SITE_URL } from '../../site.config';

// Import the brand config to assert its build settings.
// We import the module to check it compiles, then assert the config values.
import brandConfig from '../../vite.brand.config';

// vitest runs from apps/web

describe('brand site build config', () => {
  it('exports a config with outDir pointing to dist-site', () => {
    const build = (brandConfig as { build?: { outDir?: string } }).build;
    expect(build).toBeDefined();
    expect(build?.outDir).toBe(resolve(process.cwd(), 'dist-site'));
  });

  it('sets emptyOutDir to true', () => {
    const build = (brandConfig as { build?: { emptyOutDir?: boolean } }).build;
    expect(build?.emptyOutDir).toBe(true);
  });

  it('references the brand HTML entry', () => {
    const rollup = (
      brandConfig as { build?: { rollupOptions?: { input?: Record<string, string> } } }
    ).build?.rollupOptions?.input;
    expect(rollup).toBeDefined();
    expect(rollup?.app).toBe(resolve(process.cwd(), 'brand/index.html'));
  });

  it('references the legal pages', () => {
    const rollup = (
      brandConfig as { build?: { rollupOptions?: { input?: Record<string, string> } } }
    ).build?.rollupOptions?.input;
    expect(rollup?.privacy).toBe(resolve(process.cwd(), 'privacy/index.html'));
    expect(rollup?.terms).toBe(resolve(process.cwd(), 'terms/index.html'));
  });

  it('imports the config module without errors', () => {
    // The config must be a valid Vite config that imports correctly.
    expect(brandConfig).toHaveProperty('plugins');
    expect(Array.isArray((brandConfig as { plugins?: unknown }).plugins)).toBe(true);
  });

  it('keeps PUBLIC_PATHS unchanged (landing + legal, no brand paths)', () => {
    expect(PUBLIC_PATHS).toEqual(['/landing/', '/privacy/', '/terms/']);
    expect(SITE_URL).toBe('https://offlead.pages.dev');
    expect(LANDING_PATH).toBe('/landing/');
    expect(LEGAL_PATHS).toEqual(['/privacy/', '/terms/']);
  });
});
