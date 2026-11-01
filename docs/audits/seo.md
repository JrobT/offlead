# SEO audit (Task 32)

## 2026-10-31: Site switched to brand page

The deployed site is now the brand page at `/` (built by
`scripts/build-site-release.sh` into `apps/web/dist-site`). The landing page
previously at `/landing/` has moved to `/` (a `_redirects` rule handles the
old URL). The sitemap lists `/`, `/privacy/` and `/terms/`.

The audit's landing-page findings (below) were written when the landing page
was at `/landing/` and `/` was the web app (now retired, decision 74). They
need re-running on the brand page. The rest of this audit's findings are left
unchanged.

**Open (2026-11-01):**

- The brand page (`brand/index.html`) has **no JSON-LD**: the
  `SoftwareApplication` block went with the old `/landing/` page. Add a
  `MobileApplication` block with the Google Play URL once the listing is live.
- `privacy/index.html` and `terms/index.html` (line 11) still link
  `/manifest.webmanifest`, which `dist-site` doesn't have (a 404 on every
  load). Remove the link (a code fix).
- The Lighthouse scores below are from the old `/landing/` page and the web
  app. The brand site has not had a Lighthouse run (`docs/perf.md`, "Brand
  site").

Scope: the built site (`pnpm --filter @offlead/web build:site`, served with
`vite preview --config vite.brand.config.ts` on port 5176) and the code that
makes it (`apps/web/vite.brand.config.ts`, `brand/`, `privacy/`, `terms/`,
`src/site/`). Method: the `seo-audit:technical-seo-code-audit` checklist, a
manual check of the built HTML, and Lighthouse 13.5.0 (mobile emulation,
Playwright's headless Chromium; installed with `npx` outside `package.json`,
13.5.0 being older than the repo's 3-day release-age bar). The Lighthouse run
was of the web app's build, before the brand site; it has not been repeated
on the brand site.

## Result

| Check                                 | Result                                                                                                                                |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Landing title, description, canonical | Pass (unique, 50+ char description, canonical `%SITE_URL%/landing/`)                                                                  |
| OG and Twitter tags                   | Pass on landing (1200x630 `og.png`, alt text, `summary_large_image`). Legal pages had none: fixed                                     |
| Structured data                       | Missing: fixed (`SoftwareApplication` JSON-LD on the landing page)                                                                    |
| `sitemap.xml`                         | Exactly landing, privacy, terms. Legal URLs lacked the trailing slash Pages serves: fixed                                             |
| `robots.txt`                          | Pass: `Allow: /` (so `noindex` can be read) and the sitemap line                                                                      |
| `noindex` on app shell and dev pages  | Pass: `index.html` is `noindex, nofollow`; every app route, `/dev` included, is that shell                                            |
| Legal pages indexable                 | Pass (`index, follow`, canonical)                                                                                                     |
| Headings                              | Pass: one h1, h2 per section, h3 under steps                                                                                          |
| Images                                | Pass: the only images are the SVG map (`role=img` with a label) and the decorative Teemo slot (`aria-hidden`)                         |
| Internal links                        | Legal links pointed at `/privacy` and `/terms` (a redirect to the folder URL, and not the canonical): fixed to `/privacy/`, `/terms/` |
| Lighthouse mobile, `/landing/` (old)  | Performance 100, SEO 100, Accessibility 100, Best practices 100. LCP 1.2 s, CLS 0.001, TBT 0 ms. Not run on the brand site yet        |

## Fixes

- JSON-LD `SoftwareApplication` on the landing page (free, GBP 0, Web and Android; no rating, since there are no reviews). It is a data block, so the CSP does not need changing. Unit test parses it.
- Legal pages: OG tags and a Twitter card; canonical, sitemap and nav links use the trailing-slash URL (`LEGAL_PATHS` in `site.config.ts`).
- Tests: `src/site/seo.test.ts` updated; `e2e/pages.spec.ts` gains one check (one h1, JSON-LD, internal links return 200).

## Left, and what needs the real domain

- ~~`SITE_URL` in `site.config.ts` is `https://offlead.example`.~~ It is `https://offlead.uk`; canonicals, OG URLs, sitemap and robots follow it. Left: submit the sitemap in Search Console and Bing Webmaster Tools, and re-check the OG image with a link debugger.
- Confirm on `https://offlead.uk` that `/privacy` redirects to `/privacy/` and that nothing else serves a duplicate (`www.offlead.uk` also serves the site: runbook, "Domain").
- Add `MobileApplication` JSON-LD with the Google Play URL (`downloadUrl`/`installUrl`) to the brand page when the listing exists (the web app is dropped; open, above).
- ~~There is no favicon: `/favicon.ico` is a 404.~~ Fixed (ICONS): `favicon.svg`, `favicon.ico`, the apple-touch icon and a web manifest are in `apps/web/public/` and linked from the app, landing, privacy and terms pages. Check `/favicon.ico` returns 200 on the deployed site after the next deploy.
- ~~The landing page is at `/landing/`, not `/`, because `/` is the app (noindex).~~ Done: the brand page is at `/` and `/landing/` redirects to it.
- Dev-server only: `/privacy` there is the in-app route (noindex), not the static page.
