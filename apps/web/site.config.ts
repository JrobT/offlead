/**
 * The public website's address, in one place (T27). The domain offlead.uk was
 * bought on Cloudflare Domains on 2026-10-31 (decision 76); it must be attached
 * to the Pages project `offlead` before a build that uses it ships (runbook,
 * "Domain"). `offlead.pages.dev` keeps answering as the project's own address.
 * It feeds the canonical links, the Open Graph URLs, `sitemap.xml`,
 * `robots.txt` and the links the app shares (`sendLoopLink.ts`). No trailing
 * slash.
 */
export const SITE_URL = 'https://offlead.uk';

/** Where the landing page lives. `/` is the app, so the landing page has a path of its own. */
export const LANDING_PATH = '/landing/';

/** The legal pages (trailing slash, as Pages serves a folder): indexable, and also routes inside the app (`src/legal`). */
export const LEGAL_PATHS = ['/privacy/', '/terms/'] as const;

/** Every public, indexable page, for the sitemap. App routes are never listed. */
export const PUBLIC_PATHS = ['/', ...LEGAL_PATHS] as const;
