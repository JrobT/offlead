import type { Plugin } from 'vite';
import { PUBLIC_PATHS, SITE_URL } from './site.config';
import { foundersPlaceholders, legalDocuments } from './src/legal/content';
import { escapeHtml, renderLegalArticle, renderMadeBy } from './src/legal/renderHtml';
import { robotsTxt, sitemapXml } from './src/site/seo';

/**
 * The static public pages (T27): the landing page (`landing/`) and the legal
 * pages (`privacy/`, `terms/`) are extra HTML entries beside the app's own
 * `index.html`. This plugin
 *  - fills in `%SITE_URL%` (site.config.ts) in their canonical and Open Graph tags,
 *  - renders the legal article into the two legal pages from src/legal/content.ts,
 *  - puts the "Offlead is made by PropaApps" line (inline SVG mark) into every page's footer,
 *  - writes `sitemap.xml` and `robots.txt`, in the build and in the dev server,
 *  - warns at build time while `[OWNER: ...]` placeholders remain.
 * No headers or CSP here: T31 owns `_headers`.
 */
export function siteFiles(): Plugin {
  const sitemap = sitemapXml(SITE_URL, PUBLIC_PATHS);
  const robots = robotsTxt(SITE_URL);
  return {
    name: 'offlead-site-files',
    buildStart() {
      const left = foundersPlaceholders();
      if (left.length > 0 && this.environment.config.command === 'build') {
        this.warn(`legal pages still have ${left.length} [OWNER: ...] placeholders`);
      }
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html, ctx) {
        const page = /^\/(privacy|terms)\//.exec(ctx.path)?.[1] as 'privacy' | 'terms' | undefined;
        let out = html.replaceAll('%SITE_URL%', SITE_URL).replace('<!--MADE_BY-->', renderMadeBy());
        if (page) {
          const doc = legalDocuments[page];
          out = out
            .replace('%LEGAL_DESCRIPTION%', escapeHtml(doc.description))
            .replace('<!--LEGAL_ARTICLE-->', renderLegalArticle(doc));
        }
        return out;
      },
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = req.url?.split('?')[0];
        if (path === '/sitemap.xml') {
          res.setHeader('Content-Type', 'application/xml');
          res.end(sitemap);
        } else if (path === '/robots.txt') {
          res.setHeader('Content-Type', 'text/plain');
          res.end(robots);
        } else next();
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemap });
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: robots });
    },
  };
}
