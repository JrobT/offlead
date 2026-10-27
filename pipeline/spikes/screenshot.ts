// Screenshots of render.html for spike sets, for docs/evidence/T04.
//
//   pnpm --filter @offlead/pipeline exec tsx spikes/screenshot.ts [set ...]
//     [--out ../docs/evidence/T04] [--port 5177]
//
// Serves the pipeline folder with `python3 -m http.server` on the slot's
// port, opens each set in headless Chromium and waits for the map to settle.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const here = dirname(fileURLToPath(import.meta.url));
const pipelineDir = resolve(here, '..');

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: 'string', default: resolve(pipelineDir, '..', 'docs', 'evidence', 'T04') },
    port: { type: 'string', default: process.env.PORT ?? '5177' },
    suffix: { type: 'string', default: '' },
    query: { type: 'string', default: '' },
  },
});

const sets = positionals.length
  ? positionals
  : [
      'hampstead-heath-40min',
      'clapham-common-60min',
      'greenwich-park-20min',
      'greenwich-park-40min',
      'victoria-park-5000steps',
      'wandsworth-common-5000steps',
    ];
const base = `http://127.0.0.1:${values.port}`;

async function waitForServer(url: string, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Static server did not start at ${url}`);
}

async function main() {
  mkdirSync(values.out, { recursive: true });
  const server = spawn(
    'python3',
    ['-m', 'http.server', values.port, '--bind', '127.0.0.1', '--directory', pipelineDir],
    { stdio: 'ignore' },
  );
  try {
    await waitForServer(`${base}/spikes/render.html`);
    const browser = await chromium.launch({
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    });
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
      page.on('console', (msg) => {
        if (msg.type() === 'error') console.warn(`  [page] ${msg.text()}`);
      });
      page.on('pageerror', (error) => console.warn(`  [page] ${error.message}`));
      for (const set of sets) {
        const query = values.query ? `&${values.query}` : '';
        await page.goto(`${base}/spikes/render.html?set=${encodeURIComponent(set)}${query}`);
        await page.waitForFunction(
          () => (globalThis as { __ready?: boolean }).__ready === true,
          null,
          {
            timeout: 60_000,
          },
        );
        const error = await page.evaluate(() => (globalThis as { __error?: string }).__error);
        if (error) throw new Error(`${set}: ${error}`);
        await page.waitForTimeout(500); // let the last tiles fade in
        // JPEG keeps each capture ~300 KB instead of ~1 MB, fine for map review.
        const file = join(values.out, `${set}${values.suffix}.jpg`);
        await page.screenshot({ path: file, type: 'jpeg', quality: 85 });
        console.log(`  ${file}`);
      }
    } finally {
      await browser.close();
    }
  } finally {
    server.kill();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
