import { describe, expect, it } from 'vitest';
import { app } from '../src/index';

const env = { ALLOWED_ORIGINS: 'http://localhost:5173' };

describe('GET /health', () => {
  it('answers ok', async () => {
    const res = await app.request('/health', {}, env);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it('only reflects allowed origins', async () => {
    const ok = await app.request('/health', { headers: { Origin: 'http://localhost:5173' } }, env);
    expect(ok.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    const bad = await app.request('/health', { headers: { Origin: 'https://evil.example' } }, env);
    expect(bad.headers.get('access-control-allow-origin')).toBeNull();
  });
});
