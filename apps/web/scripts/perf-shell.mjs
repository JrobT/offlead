// Cold-start proxy for the app shell: loads the built app in mobile Chromium with the
// throttling Lighthouse's mobile preset uses (4x CPU slowdown, "Slow 4G": 150 ms RTT,
// 1.6 Mbps down, 750 kbps up) and a cold cache, and prints median timings over several runs.
//
//   pnpm --filter @offlead/web build        (VITE_API_BASE=https://example.workers.dev)
//   node scripts/perf-shell.mjs             (from apps/web; env: DIST, PORT, RUNS, PATH_TO_LOAD)
//
// It serves `dist` itself, gzip-compressed like Cloudflare Pages does, because `vite preview`
// sends everything uncompressed and a throttled network would then overstate the download
// about three times over. Requests to the Worker are answered locally (no traffic leaves the
// machine). This is a proxy, not the A15: the A15 numbers are taken on the phone (docs/perf.md).
/* global window, document, location, MutationObserver */
// (The functions passed to `addInitScript` and `evaluate` run in the page, not in Node.)
import { chromium } from '@playwright/test';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGzip } from 'node:zlib';

const dist = path.resolve(process.env.DIST ?? fileURLToPath(new URL('../dist', import.meta.url)));
const port = Number(process.env.PORT ?? 5176);
const runs = Number(process.env.RUNS ?? 5);
const pathToLoad = process.env.PATH_TO_LOAD ?? '/';

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
};

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  let file = path.join(dist, decodeURIComponent(url.pathname));
  if (!file.startsWith(dist)) return void res.writeHead(403).end();
  if (existsSync(file) && statSync(file).isDirectory()) file = path.join(file, 'index.html');
  // Single-page app: unknown paths without an extension get the app's index.html.
  if (!existsSync(file) && !path.extname(file)) file = path.join(dist, 'index.html');
  if (!existsSync(file)) return void res.writeHead(404).end();
  const ext = path.extname(file);
  const compress = ['.html', '.js', '.mjs', '.css', '.svg', '.json'].includes(ext);
  res.writeHead(200, {
    'Content-Type': types[ext] ?? 'application/octet-stream',
    'Cache-Control': 'no-cache',
    ...(compress ? { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } : {}),
  });
  const body = createReadStream(file);
  if (compress) body.pipe(createGzip()).pipe(res);
  else body.pipe(res);
});
await new Promise((resolve) => server.listen(port, resolve));

// Runs in the page before anything else: records paints, layout shifts, long tasks and the
// moment the goal controls (the first buttons inside <main>) exist.
const observe = () => {
  const w = window;
  w.__perf = { paints: {}, lcp: 0, cls: 0, longTasks: [], goalAt: null };
  const watch = (type, onEntry) => {
    try {
      new PerformanceObserver((list) => list.getEntries().forEach(onEntry)).observe({
        type,
        buffered: true,
      });
    } catch {
      // Not supported: the metric stays empty.
    }
  };
  watch('paint', (e) => (w.__perf.paints[e.name] = e.startTime));
  watch('largest-contentful-paint', (e) => (w.__perf.lcp = e.startTime));
  watch('layout-shift', (e) => {
    if (!e.hadRecentInput) w.__perf.cls += e.value;
  });
  watch('longtask', (e) => w.__perf.longTasks.push([e.startTime, e.duration]));
  const look = () => {
    if (w.__perf.goalAt === null && document.querySelector('main button')) {
      w.__perf.goalAt = performance.now();
      mo.disconnect();
    }
  };
  const mo = new MutationObserver(look);
  mo.observe(document, { childList: true, subtree: true });
};

const median = (values) => {
  const sorted = values.filter((v) => v !== null && v !== undefined).sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
};

const browser = await chromium.launch();
const results = [];
try {
  for (let i = 0; i < runs; i++) {
    const context = await browser.newContext({
      viewport: { width: 412, height: 823 },
      deviceScaleFactor: 1.75,
      isMobile: true,
      hasTouch: true,
      colorScheme: 'light',
    });
    // The Worker does not exist here: answer its calls so nothing leaves the machine.
    await context.route('https://example.workers.dev/**', (route) =>
      route.fulfill({ status: 202, body: '' }),
    );
    const page = await context.newPage();
    await page.addInitScript(observe);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 150,
      downloadThroughput: (1638.4 * 1024) / 8,
      uploadThroughput: (750 * 1024) / 8,
    });
    await page.goto(`http://localhost:${port}${pathToLoad}`, { waitUntil: 'load' });
    // Let the idle work finish too (warm chunks, telemetry, settings).
    await page.waitForTimeout(6000);
    const data = await page.evaluate(() => {
      const p = window.__perf;
      const fcp = p.paints['first-contentful-paint'] ?? null;
      const goalAt = p.goalAt;
      const tbt = p.longTasks
        .filter(([start]) => fcp !== null && start >= fcp)
        .reduce((sum, [, dur]) => sum + Math.max(0, dur - 50), 0);
      const resources = performance
        .getEntriesByType('resource')
        .filter((r) => r.name.startsWith(location.origin));
      const sum = (rs) => rs.reduce((s, r) => s + r.encodedBodySize, 0);
      const early = resources.filter((r) => goalAt !== null && r.responseEnd <= goalAt);
      const js = (r) => /\.m?js$/.test(new URL(r.name).pathname);
      const nav = performance.getEntriesByType('navigation')[0];
      return {
        fcp,
        lcp: p.lcp,
        cls: p.cls,
        tbt,
        goalAt,
        load: nav ? nav.loadEventEnd : null,
        jsKBBeforeGoal: sum(early.filter(js)) / 1000,
        jsKBTotal: sum(resources.filter(js)) / 1000,
        requestsBeforeGoal: early.length,
        requestsTotal: resources.length,
        longTasks: p.longTasks.length,
        // Which files came before the goal controls, and which after (from the last run).
        files: resources.map((r) => [
          new URL(r.name).pathname.replace('/assets/', ''),
          Math.round(r.encodedBodySize / 100) / 10,
          goalAt !== null && r.responseEnd <= goalAt ? 'first load' : 'after',
        ]),
      };
    });
    results.push(data);
    await context.close();
  }
} finally {
  await browser.close();
  server.close();
}

const keys = Object.keys(results[0] ?? {}).filter((k) => k !== 'files');
const summary = Object.fromEntries(keys.map((k) => [k, median(results.map((r) => r[k]))]));
console.log(
  JSON.stringify(
    {
      dist,
      runs,
      throttling: 'CPU 4x, Slow 4G, cold cache',
      summary,
      files: results.at(-1)?.files,
    },
    null,
    2,
  ),
);
