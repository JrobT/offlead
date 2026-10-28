import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LANDING_PATH, LEGAL_PATHS, PUBLIC_PATHS, SITE_URL } from '../../site.config';
import { absoluteUrl, robotsTxt, sitemapXml } from './seo';

describe('seo files', () => {
  it('joins the base and a path once', () => {
    expect(absoluteUrl('https://x.test/', '/privacy')).toBe('https://x.test/privacy');
  });

  it('the sitemap lists exactly the public pages', () => {
    const xml = sitemapXml('https://x.test', PUBLIC_PATHS);
    const locs = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
    expect(locs).toEqual([
      'https://x.test/landing/',
      'https://x.test/privacy/',
      'https://x.test/terms/',
    ]);
  });

  it('robots.txt allows crawling (so noindex is seen) and names the sitemap', () => {
    const txt = robotsTxt(SITE_URL);
    expect(txt).toContain('Allow: /');
    expect(txt).not.toMatch(/Disallow: \//);
    expect(txt).toContain(`Sitemap: ${SITE_URL}/sitemap.xml`);
  });

  it('keeps the base URL in one constant, with no trailing slash', () => {
    expect(SITE_URL.endsWith('/')).toBe(false);
    expect(LANDING_PATH).toBe('/landing/');
    expect(LEGAL_PATHS).toEqual(['/privacy/', '/terms/']);
  });
});

describe('page heads', () => {
  // vitest runs from apps/web
  const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');

  it('the app shell is noindex', () => {
    expect(read('index.html')).toMatch(/<meta name="robots" content="noindex/);
  });

  it('the landing page is indexable and complete', () => {
    const html = read('landing/index.html');
    expect(html).toMatch(/<title>[^<]{10,60}<\/title>/);
    expect(html).toMatch(/name="description"\s+content="[^"]{50,160}"/s);
    expect(html).toContain('content="index, follow');
    expect(html).toContain('rel="canonical" href="%SITE_URL%/landing/"');
    expect(html).toContain('og:image" content="%SITE_URL%/landing/og.png"');
    expect(html).toContain('twitter:card');
    // The only script is the JSON-LD data block, which never runs and makes no request.
    expect(html.match(/<script[^>]*>/g)).toEqual(['<script type="application/ld+json">']);
    expect(html).not.toMatch(/https?:\/\/(?!www\.w3|schema\.org)/); // no third-party requests or hard-coded domain
  });

  it('the landing page carries valid SoftwareApplication structured data', () => {
    const html = read('landing/index.html').replaceAll('%SITE_URL%', 'https://x.test');
    const raw = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)?.[1];
    const data = JSON.parse(raw ?? '');
    expect(data['@type']).toBe('SoftwareApplication');
    expect(data.name).toBe('Offlead');
    expect(data.url).toBe('https://x.test/landing/');
    expect(data.image).toBe('https://x.test/landing/og.png');
    expect(data.applicationCategory).toBe('LifestyleApplication');
    expect(data.offers.price).toBe('0');
  });

  it.each(['privacy', 'terms'])('%s page is indexable with a canonical', (page) => {
    const html = read(`${page}/index.html`);
    expect(html).toContain('content="index, follow"');
    expect(html).toContain(`href="%SITE_URL%/${page}/"`);
    expect(html).toContain('<!--LEGAL_ARTICLE-->');
  });
});
