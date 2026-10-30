// @vitest-environment node
import { mkdtemp, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  allChunks,
  indexEntries,
  kb,
  SHELL_BUDGET_BYTES,
  shellChunks,
  staticImports,
  total,
} from './bundleBudget';

// The app shell budget (SPEC §13, T26): the JS the first screen downloads is at most 150 KB gzip.
// This builds the app for real into a temp folder (about a second) and measures what
// index.html loads, so a PR that pulls the map, Dexie, zod, Motion or the share renderer back
// into the first load fails here, in `pnpm test`, which CI runs. `pnpm check:bundle` runs just
// this file; BUNDLE_REPORT=1 prints the per-chunk table that docs/perf.md quotes.

const webRoot = path.resolve(import.meta.dirname, '../..');
let dist = '';

/** Text that only the named library leaves in a minified chunk. */
const LAZY_MARKERS: Record<string, string> = {
  MapLibre: 'MapLibre',
  Dexie: 'DexieError',
  zod: 'ZodError',
  'the share renderer': 'toBlob',
  // Motion's animation engine (T25 put it in the first load; Teemo loads it lazily). The shell
  // may keep only <MotionConfig>.
  Motion: 'data-framer-appear-id',
  // The PropaApps mark (B1) is in Settings and the legal pages, both lazy; its outlines are about
  // 5 KB of path data that no first screen needs. "Offlead is made by" sits in the same file.
  'the PropaApps mark': 'Offlead is made by',
};

beforeAll(async () => {
  dist = await mkdtemp(path.join(os.tmpdir(), 'offlead-bundle-'));
  const previous = { node: process.env.NODE_ENV, flag: process.env.VITE_DEV_PAGES };
  process.env.NODE_ENV = 'production';
  delete process.env.VITE_DEV_PAGES;
  try {
    await build({
      root: webRoot,
      configFile: path.join(webRoot, 'vite.config.ts'),
      mode: 'production',
      logLevel: 'silent',
      build: { outDir: dist, emptyOutDir: true, reportCompressedSize: false },
    });
  } finally {
    if (previous.node === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous.node;
    if (previous.flag !== undefined) process.env.VITE_DEV_PAGES = previous.flag;
  }
}, 120_000);

afterAll(async () => {
  if (dist) await rm(dist, { recursive: true, force: true });
});

describe('app shell bundle budget (SPEC §13)', () => {
  it('first-load JS is at most 150 KB gzip', () => {
    const shell = shellChunks(dist);
    if (process.env.BUNDLE_REPORT) {
      const lines = ['', 'First load (index.html and everything it imports statically):'];
      for (const c of shell)
        lines.push(`  ${kb(c.gzip).padStart(7)} KB gzip  ${kb(c.raw).padStart(7)} KB  ${c.file}`);
      lines.push(
        `  ${kb(total(shell, 'gzip')).padStart(7)} KB gzip  ${kb(total(shell, 'raw')).padStart(7)} KB  TOTAL`,
      );
      const inShell = new Set(shell.map((c) => c.file));
      lines.push('', 'Lazy chunks (fetched on demand):');
      for (const c of allChunks(dist).filter((c) => !inShell.has(c.file))) {
        lines.push(`  ${kb(c.gzip).padStart(7)} KB gzip  ${kb(c.raw).padStart(7)} KB  ${c.file}`);
      }
      console.info(lines.join('\n'));
    }
    expect(shell.length).toBeGreaterThan(1);
    const gzip = total(shell, 'gzip');
    expect(
      gzip,
      `first-load JS is ${kb(gzip)} KB gzip, over the ${kb(SHELL_BUDGET_BYTES)} KB budget:\n` +
        shell
          .slice(0, 8)
          .map((c) => `  ${kb(c.gzip)} KB  ${c.file}`)
          .join('\n'),
    ).toBeLessThanOrEqual(SHELL_BUDGET_BYTES);
  });

  it('keeps the map, Dexie, zod, Motion, the share renderer and the PropaApps mark out of the first load', () => {
    const shell = shellChunks(dist);
    const lazy = allChunks(dist).filter((c) => !shell.some((s) => s.file === c.file));
    const read = (file: string) => readFileSync(path.join(dist, 'assets', file), 'utf8');
    for (const [name, marker] of Object.entries(LAZY_MARKERS)) {
      // The marker is real: some lazy chunk holds it, so "not in the shell" is not an empty search.
      expect(
        lazy.some((c) => read(c.file).includes(marker)),
        `${name}: no lazy chunk contains "${marker}", so this check has gone stale`,
      ).toBe(true);
      const inShell = shell.filter((c) => read(c.file).includes(marker)).map((c) => c.file);
      expect(inShell, `${name} is in the first load`).toEqual([]);
    }
  });
});

describe('bundle measuring', () => {
  it('reads the module script and preloads from index.html', () => {
    const html = `<script>var a=1</script><script type="module" crossorigin src="/assets/app-1.js"></script>
      <link rel="modulepreload" crossorigin href="/assets/react-2.js"><link rel="stylesheet" href="/assets/app.css">`;
    expect(indexEntries(html)).toEqual(['assets/app-1.js', 'assets/react-2.js']);
  });

  it('follows static imports and re-exports, not dynamic import()', () => {
    const code = `import{a as e}from"./a-1.js";import"./b-2.js";export{x}from"./c-3.js";const l=()=>import("./lazy-4.js");`;
    expect(staticImports(code)).toEqual(['a-1.js', 'b-2.js', 'c-3.js']);
  });
});
