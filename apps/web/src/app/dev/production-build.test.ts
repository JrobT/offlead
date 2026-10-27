import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { build } from 'vite';
import { afterAll, describe, expect, it } from 'vitest';

// Dev pages must not ship. This builds the app for real, into a temp folder,
// and looks inside every emitted file for text that only dev pages contain
// (their headings and the registry's intro line). A second build with
// VITE_DEV_PAGES=true proves the markers would be found if they were there,
// so a pass can't be an empty search.

const webRoot = path.resolve(import.meta.dirname, '../../..');
const MARKERS = ['Offlead UI kit', 'Screen-off recording', 'Every file in src/dev'];
const dirs: string[] = [];

async function buildInto(devPages: boolean): Promise<string> {
  const outDir = await mkdtemp(path.join(os.tmpdir(), 'offlead-dist-'));
  dirs.push(outDir);
  const previous = { node: process.env.NODE_ENV, flag: process.env.VITE_DEV_PAGES };
  process.env.NODE_ENV = 'production';
  if (devPages) process.env.VITE_DEV_PAGES = 'true';
  else delete process.env.VITE_DEV_PAGES;
  try {
    await build({
      root: webRoot,
      configFile: path.join(webRoot, 'vite.config.ts'),
      mode: 'production',
      logLevel: 'silent',
      build: { outDir, emptyOutDir: true, reportCompressedSize: false },
    });
  } finally {
    if (previous.node === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous.node;
    if (previous.flag === undefined) delete process.env.VITE_DEV_PAGES;
    else process.env.VITE_DEV_PAGES = previous.flag;
  }
  return outDir;
}

async function textFiles(dir: string): Promise<Array<{ file: string; text: string }>> {
  const names = await readdir(dir, { recursive: true });
  const found: Array<{ file: string; text: string }> = [];
  for (const name of names) {
    if (!/\.(js|css|html|map)$/.test(name)) continue;
    found.push({ file: name, text: await readFile(path.join(dir, name), 'utf8') });
  }
  return found;
}

afterAll(async () => {
  await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
});

describe('production build', () => {
  it('contains no dev-page code, and emits no dev-page chunks', async () => {
    const files = await textFiles(await buildInto(false));
    expect(files.length).toBeGreaterThan(2);
    for (const marker of MARKERS) {
      const hits = files.filter((f) => f.text.includes(marker)).map((f) => f.file);
      expect(hits, `"${marker}" found in the production build`).toEqual([]);
    }
    // The routes aren't registered either, so /dev falls through to not-found.
    expect(files.some((f) => /\/dev\/:name|dev\/:name/.test(f.text))).toBe(false);
  }, 60_000);

  it('does contain them when dev pages are switched on (so the check above can fail)', async () => {
    const files = await textFiles(await buildInto(true));
    for (const marker of MARKERS) {
      expect(
        files.some((f) => f.text.includes(marker)),
        `"${marker}" missing from the dev-pages build`,
      ).toBe(true);
    }
  }, 60_000);
});
