/**
 * The public website's address, in one place (T27). For now the free
 * Cloudflare Pages address: no domain is bought until the app works. When
 * one is, change this constant and rebuild. It feeds the canonical
 * links, the Open Graph URLs, `sitemap.xml` and `robots.txt` (see
 * `vite.site.ts`). No trailing slash.
 *
 */
export const SITE_URL = 'https://offlead.pages.dev';

/** Where the landing page lives. `/` is the app, so the landing page has a path of its own. */
export const LANDING_PATH = '/landing/';

/** The legal pages (trailing slash, as Pages serves a folder): indexable, and also routes inside the app (`src/legal`). */
export const LEGAL_PATHS = ['/privacy/', '/terms/'] as const;

/** Every public, indexable page, for the sitemap. App routes are never listed. */
export const PUBLIC_PATHS = [LANDING_PATH, ...LEGAL_PATHS] as const;
