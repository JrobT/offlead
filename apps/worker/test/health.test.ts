import { describe, expect, it } from 'vitest';
import { env } from 'cloudflare:workers';
import { get, send, testEnv, useHarness } from './helpers';

useHarness();

describe('GET /health', () => {
  it('answers ok', async () => {
    const res = await send('/health', {}, testEnv());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it('only reflects allowed origins', async () => {
    const ok = await get('/health');
    expect(ok.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    const bad = await get('/health', testEnv(), { Origin: 'https://evil.example' });
    expect(bad.headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('the Workers test runtime', () => {
  it('has the real bindings from wrangler.toml and the migrated D1', async () => {
    const tables = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
    ).all<{ name: string }>();
    const names = tables.results.map((t) => t.name);
    for (const table of ['events_daily', 'limit_counters', 'offlead_reports', 'park_scores']) {
      expect(names).toContain(table);
    }
    // Migration 0008 (decision 67): the tables keyed by a person are gone.
    expect(names).not.toContain('events_seen');
    expect(names).not.toContain('report_guards');
    expect(typeof env.DATA.get).toBe('function');
  });
});
