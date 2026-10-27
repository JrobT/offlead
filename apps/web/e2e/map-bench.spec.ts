// Frame-time benchmark for the route draw and a pan, under Chrome DevTools' 6x CPU
// throttling. Not part of the normal run: MAP_BENCH=1 pnpm exec playwright test
// e2e/map-bench.spec.ts --project=mobile-light
//
// The headless browser renders with a software GL, so absolute numbers are far
// worse than a phone GPU's; use them to compare changes, not as a budget. The real
// A15 measurement happens at the checkpoint.
import { expect, test } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { stubBasemap, waitForIdle } from './map-support';

test.skip(!process.env.MAP_BENCH, 'benchmark only (MAP_BENCH=1)');
test.skip(({ browserName }) => browserName !== 'chromium', 'needs the Chrome DevTools protocol');

interface Stats {
  frames: number;
  medianMs: number;
  p95Ms: number;
  maxMs: number;
  over50msShare: number;
  paintCalls?: number;
  paintMsTotal?: number;
}

test('route draw and pan frame times at 6x CPU throttling', async ({ page }) => {
  await stubBasemap(page);
  await page.goto('/dev/map');
  await expect(page.getByTestId('walk-map')).toHaveAttribute('data-route-state', 'drawn', {
    timeout: 20_000,
  });
  await waitForIdle(page);
  const client = await page.context().newCDPSession(page);
  await client.send('Emulation.setCPUThrottlingRate', { rate: 6 });

  const run = (kind: 'draw' | 'pan') =>
    page.evaluate(async (what) => {
      type Handle = {
        replayDraw(): void;
        map: {
          setPaintProperty: (...a: unknown[]) => unknown;
          panBy(o: number[], opts: object): void;
          once(e: string, f: () => void): void;
        };
      };
      const handle = (window as unknown as { __walkMap: Handle }).__walkMap;
      const el = document.querySelector('[data-testid="walk-map"]') as HTMLElement;
      const deltas: number[] = [];
      let paintCalls = 0;
      let paintMs = 0;
      const original = handle.map.setPaintProperty.bind(handle.map);
      handle.map.setPaintProperty = (...args: unknown[]) => {
        const t0 = performance.now();
        const out = original(...args);
        paintMs += performance.now() - t0;
        paintCalls += 1;
        return out;
      };
      let last = performance.now();
      let running = true;
      const tick = (t: number) => {
        if (!running) return;
        deltas.push(t - last);
        last = t;
        requestAnimationFrame(tick);
      };
      await new Promise<void>((resolve) => {
        if (what === 'draw') {
          handle.replayDraw();
          requestAnimationFrame(tick);
          // The attribute follows React state, so first wait for it to say "drawing".
          let seen = false;
          const poll = () => {
            if (el.dataset.routeState === 'drawing') seen = true;
            if (seen && el.dataset.routeState === 'drawn') resolve();
            else requestAnimationFrame(poll);
          };
          requestAnimationFrame(poll);
        } else {
          requestAnimationFrame(tick);
          handle.map.once('moveend', () => resolve());
          handle.map.panBy([-260, 120], { duration: 1500 });
        }
      });
      running = false;
      handle.map.setPaintProperty = original;
      const sorted = [...deltas.slice(1)].sort((a, b) => a - b);
      const at = (q: number) =>
        sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] ?? 0;
      return {
        frames: sorted.length,
        medianMs: at(0.5),
        p95Ms: at(0.95),
        maxMs: sorted[sorted.length - 1] ?? 0,
        over50msShare: sorted.filter((d) => d > 50).length / Math.max(1, sorted.length),
        paintCalls,
        paintMsTotal: paintMs,
      } satisfies Stats;
    }, kind);

  const draws: Stats[] = [];
  for (let i = 0; i < 3; i++) draws.push(await run('draw'));
  const pan = await run('pan');
  const result = { throttle: '6x CPU, software GL (headless Chromium)', draws, pan };
  console.log(JSON.stringify(result, null, 2));
  if (process.env.EVIDENCE_TASK) {
    const dir = path.resolve(
      import.meta.dirname,
      '../../../docs/evidence',
      process.env.EVIDENCE_TASK,
    );
    await mkdir(dir, { recursive: true });
    await writeFile(
      path.join(dir, `bench-${process.env.MAP_BENCH_LABEL ?? 'run'}.json`),
      `${JSON.stringify(result, null, 2)}\n`,
    );
  }
});
