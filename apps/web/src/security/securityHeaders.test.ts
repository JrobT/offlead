// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import styleDark from '../lib/map/style-dark.json';
import styleLight from '../lib/map/style-light.json';
import {
  DEFAULT_API_BASE,
  MAP_ORIGINS,
  connectOrigin,
  contentSecurityPolicy,
  inlineScripts,
  pagesHeaders,
  scriptHash,
} from './securityHeaders';

function directive(csp: string, name: string): string[] {
  const found = csp.split('; ').find((d) => d.split(' ')[0] === name);
  return found ? found.split(' ').slice(1) : [];
}

const PROD = { apiBase: 'https://api.offlead.example', scriptHashes: ["'sha256-abc='"] };

describe('connectOrigin', () => {
  it('keeps https origins and drops the path and any credentials', () => {
    expect(connectOrigin('https://w.example.workers.dev/v1/')).toBe(
      'https://w.example.workers.dev',
    );
    expect(connectOrigin('https://key@api.example.test/42')).toBe('https://api.example.test');
  });

  it('allows plain http only to a local host', () => {
    expect(connectOrigin('http://localhost:8787')).toBe('http://localhost:8787');
    expect(connectOrigin('http://127.0.0.1:8791')).toBe('http://127.0.0.1:8791');
    expect(connectOrigin('http://api.offlead.example')).toBeNull();
  });

  it('refuses anything that would widen the policy', () => {
    for (const raw of ['*', 'https:', 'data:text/plain,x', 'javascript:alert(1)', '', undefined]) {
      expect(connectOrigin(raw)).toBeNull();
    }
  });
});

describe('contentSecurityPolicy', () => {
  it('allows scripts only from our origin and the hashed inline script', () => {
    const csp = contentSecurityPolicy(PROD);
    expect(directive(csp, 'script-src')).toEqual(["'self'", "'sha256-abc='"]);
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).not.toContain('unsafe-eval');
    expect(directive(csp, 'default-src')).toEqual(["'self'"]);
    expect(directive(csp, 'object-src')).toEqual(["'none'"]);
    expect(directive(csp, 'base-uri')).toEqual(["'none'"]);
    expect(directive(csp, 'frame-ancestors')).toEqual(["'none'"]);
  });

  it('connects to our origin, the Worker and the basemap host only', () => {
    const csp = contentSecurityPolicy(PROD);
    expect(directive(csp, 'connect-src')).toEqual([
      "'self'",
      ...MAP_ORIGINS,
      'https://api.offlead.example',
    ]);
    expect(directive(csp, 'upgrade-insecure-requests')).toEqual([]);
    expect(csp).toContain('upgrade-insecure-requests');
  });

  it('has no postcode service and no crash-report host: postcodes are looked up from our own files', () => {
    const csp = contentSecurityPolicy(PROD);
    expect(csp).not.toMatch(/postcodes\.io/);
    expect(csp).not.toMatch(/sentry/i);
  });

  it('falls back to the app default Worker and then skips upgrade-insecure-requests', () => {
    const csp = contentSecurityPolicy({ scriptHashes: [] });
    expect(directive(csp, 'connect-src')).toContain(DEFAULT_API_BASE);
    expect(csp).not.toContain('upgrade-insecure-requests');
  });

  it('ignores an unsafe API base rather than allowing it', () => {
    const csp = contentSecurityPolicy({ ...PROD, apiBase: 'http://api.offlead.example' });
    expect(directive(csp, 'connect-src')).toEqual(["'self'", ...MAP_ORIGINS]);
  });

  it('covers every remote origin the basemap styles fetch from', () => {
    // `metadata` only names where the style was forked from; nothing fetches it.
    const fetched = JSON.stringify(
      [styleLight, styleDark].map((style) => ({ ...style, metadata: undefined })),
    ).match(/https?:\/\/[^"/{}]+/g);
    expect(fetched?.length).toBeGreaterThan(0);
    for (const url of fetched ?? []) expect(MAP_ORIGINS).toContain(new URL(url).origin);
  });

  it('uses the same default Worker address as the app', () => {
    const client = readFileSync(new URL('../lib/api/client.ts', import.meta.url), 'utf8');
    expect(client).toContain(`?? '${DEFAULT_API_BASE}'`);
  });
});

describe('inline script hashing', () => {
  it('finds only scripts without src', () => {
    const html = `<script>a()</script><script type="module" src="/x.js"></script>
      <script type="module">b()</script>`;
    expect(inlineScripts(html)).toEqual(['a()', 'b()']);
  });

  it('hashes as browsers do (SHA-256 of the exact body, base64)', async () => {
    const body = '\n  try { x(); } catch (e) {}\n';
    const expected = createHash('sha256').update(body, 'utf8').digest('base64');
    expect(await scriptHash(body)).toBe(`'sha256-${expected}'`);
  });

  it('hashes the theme script in index.html', async () => {
    const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
    const scripts = inlineScripts(html);
    expect(scripts).toHaveLength(1);
    expect(scripts[0]).toContain("localStorage.getItem('offlead.theme')");
  });
});

describe('pagesHeaders', () => {
  it('applies the CSP and the hardening headers to every path', () => {
    const text = pagesHeaders(PROD);
    const lines = text.split('\n\n')[0]!.trimEnd().split('\n');
    expect(lines[0]).toBe('/*');
    const headers = new Map(
      lines.slice(1).map((l) => {
        const i = l.indexOf(': ');
        return [l.slice(0, i).trim(), l.slice(i + 2)] as const;
      }),
    );
    expect(headers.get('Content-Security-Policy')).toBe(contentSecurityPolicy(PROD));
    expect(headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(headers.get('X-Frame-Options')).toBe('DENY');
    expect(headers.get('Strict-Transport-Security')).toMatch(/^max-age=\d{8}/);
    expect(headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(headers.get('Permissions-Policy')).toContain('geolocation=(self)');
    expect(headers.get('Permissions-Policy')).toContain('camera=()');
  });

  it('never caches the page that names the chunks, and caches hashed assets for good', () => {
    const blocks = new Map(
      pagesHeaders(PROD)
        .trimEnd()
        .split('\n\n')
        .map((b) => {
          const [path, ...rest] = b.split('\n');
          return [path, rest.map((l) => l.trim())] as const;
        }),
    );
    expect(blocks.get('/')).toEqual(['Cache-Control: no-cache']);
    expect(blocks.get('/index.html')).toEqual(['Cache-Control: no-cache']);
    expect(blocks.get('/assets/*')).toEqual(['Cache-Control: public, max-age=31536000, immutable']);
    // Postcode files live in a folder named after their data release (vite.postcodes.ts).
    expect(blocks.get('/pc/*')).toEqual(['Cache-Control: public, max-age=31536000, immutable']);
    // Pages joins a header set by two matching rules, so the catch-all must not set one.
    expect(blocks.get('/*')?.some((l) => l.startsWith('Cache-Control'))).toBe(false);
  });
});
