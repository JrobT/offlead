// Router spike: full-page PNGs of router-compare.html, one per start and target.
//
//   pnpm --filter @offlead/pipeline exec tsx spikes/router-screenshot.ts \
//     --dir london --out ../docs/evidence/ROUTER clapham-common-40m hampstead-heath-60m
//
// Serves the pipeline folder with `python3 -m http.server` on slot 3's port
// 8995 and stops it afterwards.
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
    dir: { type: 'string', default: 'london' },
    out: { type: 'string', default: resolve(pipelineDir, 'out', 'router-spike') },
    port: { type: 'string', default: '8995' },
  },
});
const base = `http://127.0.0.1:${values.port}`;

async function waitForServer(url: string, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Static server did not start at ${url}`);
}

async function main() {
  const outDir = resolve(values.out);
  mkdirSync(outDir, { recursive: true });
  const server = spawn(
    'python3',
    ['-m', 'http.server', values.port, '--bind', '127.0.0.1', '--directory', pipelineDir],
    { stdio: 'ignore' },
  );
  try {
    await waitForServer(`${base}/spikes/router-compare.html`);
    const browser = await chromium.launch({
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    });
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      page.on('console', (msg) => {
        if (msg.type() === 'error') console.warn(`  [page] ${msg.text()}`);
      });
      page.on('pageerror', (error) => console.warn(`  [page] ${error.message}`));
      for (const file of positionals) {
        await page.goto(
          `${base}/spikes/router-compare.html?dir=${encodeURIComponent(values.dir)}&file=${encodeURIComponent(file)}`,
        );
        await page.waitForFunction(
          () => (globalThis as { __ready?: boolean }).__ready === true,
          null,
          { timeout: 180_000 },
        );
        const error = await page.evaluate(() => (globalThis as { __error?: string }).__error);
        if (error) throw new Error(`${file}: ${error}`);
        const path = join(outDir, `${file}.png`);
        await page.screenshot({ path, fullPage: true });
        console.log(`  ${path}`);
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
