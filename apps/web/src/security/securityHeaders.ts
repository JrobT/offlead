// Security headers for the web build on Cloudflare Pages (T31).
//
// Build-time only: vite.config.ts calls `pagesHeaders` after the bundle is
// written and saves the result as `dist/_headers`, which Pages applies to
// every response. Nothing here ships in the app bundle.
//
// The Content-Security-Policy allows exactly what the app loads:
//
// - scripts: our own bundle, plus the inline theme script in index.html by
//   its SHA-256 hash (no 'unsafe-inline', no 'unsafe-eval');
// - connections: our own origin, the Worker (VITE_API_BASE), OpenFreeMap
//   (the basemap's TileJSON, vector tiles and glyphs: src/lib/map/style-*.json
//   and prefetch.ts), and postcodes.io (the postcode lookup goes straight there, decision 67);
// - fonts and styles: our own origin only (fonts are self-hosted), plus the
//   hash of the one `<style>` React Aria injects;
// - images: our own origin, plus data: and blob: (inlined assets and the
//   share-card previews);
// - workers: our own origin (MapLibre's worker is a bundled file).
//
// The Android app does not get these headers: its WebView loads the bundled
// files from https://localhost, and Capacitor injects its bridge as an inline
// script, which a CSP meta tag would block. See docs/audits/security.md.

/** Where the basemap's TileJSON, tiles and glyphs come from (src/lib/map/style-*.json). */
export const MAP_ORIGINS: readonly string[] = ['https://tiles.openfreemap.org'];

/** Where a postcode is looked up (src/features/walk/startPointApi.ts): straight from the app, with CORS. */
export const POSTCODE_ORIGINS: readonly string[] = ['https://api.postcodes.io'];

/**
 * Inline `<style>` elements that libraries inject at run time, by hash.
 * React Aria's usePress adds one (`#react-aria-pressable-style`, a
 * touch-action rule); inlineStyles.test.tsx renders it and fails if its text,
 * and so this hash, changes with an upgrade.
 */
export const INLINE_STYLE_HASHES: readonly string[] = [
  "'sha256-38RhXrc7EdReTKsOm23ZPOCUgniTUUcjky8QOOrQx6o='",
];

/** The app's default Worker address when VITE_API_BASE is unset (src/lib/api/client.ts). */
export const DEFAULT_API_BASE = 'http://localhost:8787';

const LOCAL_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * The origin of a URL the app may connect to: https anywhere, http only on a
 * local host (dev and preview builds). Anything else is null, so a typo in an
 * environment variable can't widen the policy to a scheme or a wildcard.
 */
export function connectOrigin(raw: string | undefined): string | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol === 'https:') return url.origin;
  if (url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname)) return url.origin;
  return null;
}

/** The bodies of the inline (no `src`) scripts in an HTML document. */
export function inlineScripts(html: string): string[] {
  const scripts: string[] = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  for (const m of html.matchAll(re)) {
    const attrs = m[1] ?? '';
    if (/\bsrc\s*=/i.test(attrs)) continue;
    scripts.push(m[2] ?? '');
  }
  return scripts;
}

/** A CSP source expression for one inline script: `'sha256-<base64>'`. */
export async function scriptHash(body: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body));
  let binary = '';
  for (const byte of new Uint8Array(digest)) binary += String.fromCharCode(byte);
  return `'sha256-${btoa(binary)}'`;
}

export interface HeaderOptions {
  /** VITE_API_BASE: the Worker the app calls. */
  apiBase?: string | undefined;
  /** Hashes of the inline scripts in index.html (`scriptHash`). */
  scriptHashes: readonly string[];
}

export function contentSecurityPolicy(options: HeaderOptions): string {
  const api = connectOrigin(options.apiBase ?? DEFAULT_API_BASE);
  const connect = ["'self'", ...MAP_ORIGINS, ...POSTCODE_ORIGINS];
  if (api) connect.push(api);
  const directives: [string, ...string[]][] = [
    ['default-src', "'self'"],
    ['script-src', "'self'", ...options.scriptHashes],
    ['style-src', "'self'", ...INLINE_STYLE_HASHES],
    ['img-src', "'self'", 'data:', 'blob:'],
    ['font-src', "'self'"],
    ['connect-src', ...new Set(connect)],
    ['worker-src', "'self'"],
    ['manifest-src', "'self'"],
    ['media-src', "'self'"],
    ['object-src', "'none'"],
    ['frame-src', "'none'"],
    ['base-uri', "'none'"],
    ['form-action', "'none'"],
    ['frame-ancestors', "'none'"],
  ];
  // Only when nothing is plain http: a local preview build talks to http://localhost.
  if (!connect.some((o) => o.startsWith('http:'))) directives.push(['upgrade-insecure-requests']);
  return directives.map((d) => d.join(' ')).join('; ');
}

/** The other headers every page gets. */
export const STATIC_HEADERS: readonly (readonly [string, string])[] = [
  ['Strict-Transport-Security', 'max-age=31536000; includeSubDomains'],
  ['X-Content-Type-Options', 'nosniff'],
  ['X-Frame-Options', 'DENY'],
  ['Referrer-Policy', 'strict-origin-when-cross-origin'],
  ['Cross-Origin-Opener-Policy', 'same-origin'],
  // Location is the app's job; nothing else is used.
  [
    'Permissions-Policy',
    'geolocation=(self), camera=(), microphone=(), payment=(), usb=(), serial=(), bluetooth=(), hid=(), midi=(), display-capture=()',
  ],
];

/**
 * Caching (stale-chunk recovery). The page that names the hashed chunks must
 * never be served stale, or a tab keeps asking for chunks the last deploy
 * removed; the hashed files themselves never change, so they are cached for a
 * year. Pages joins a header that several rules set, so Cache-Control lives
 * only in these blocks, not in `/*`.
 */
export const CACHE_RULES: readonly (readonly [string, string])[] = [
  ['/', 'no-cache'],
  ['/index.html', 'no-cache'],
  ['/assets/*', 'public, max-age=31536000, immutable'],
];

/** The `_headers` file for Cloudflare Pages: every path gets the CSP and the headers above, plus the cache rules. */
export function pagesHeaders(options: HeaderOptions): string {
  const lines = ['/*', `  Content-Security-Policy: ${contentSecurityPolicy(options)}`];
  for (const [name, value] of STATIC_HEADERS) lines.push(`  ${name}: ${value}`);
  for (const [path, cache] of CACHE_RULES) lines.push('', path, `  Cache-Control: ${cache}`);
  return `${lines.join('\n')}\n`;
}
