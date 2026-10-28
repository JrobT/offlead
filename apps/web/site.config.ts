/**
 * The public website's address, in one place (T27). The domain is not chosen
 * yet: when it is, change this constant and rebuild. It feeds the canonical
 * links, the Open Graph URLs, `sitemap.xml` and `robots.txt` (see
 * `vite.site.ts`). No trailing slash.
 *
 * `.example` is a reserved name that can never resolve, so a build made before
 * the domain is chosen cannot point search engines at somebody else's site.
 */
export const SITE_URL = 'https://offlead.example';

/** Where the landing page lives. `/` is the app, so the landing page has a path of its own. */
export const LANDING_PATH = '/landing/';

/** The legal pages (trailing slash, as Pages serves a folder): indexable, and also routes inside the app (`src/legal`). */
export const LEGAL_PATHS = ['/privacy/', '/terms/'] as const;

/** Every public, indexable page, for the sitemap. App routes are never listed. */
export const PUBLIC_PATHS = [LANDING_PATH, ...LEGAL_PATHS] as const;
