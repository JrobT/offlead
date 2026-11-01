# V6: checks of the living-map site (2026-11-01)

Everything here ran on the built site (`pnpm build:site`, served by `vite preview`), in Playwright's
Chromium, by `apps/web/e2e/brand-site.spec.ts` and `brand-screens.spec.ts` (47 tests) unless it says
otherwise. Not done: the Samsung A15's Chrome (the owner's call, 2026-11-01), and a screen reader
read-through.

| Check                                                              | Result                                                                                                  |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| axe (WCAG 2.2 AA), light and dark, live map, at the top and at each section | 0 violations. (Reveals are let finish first: contrast is judged at rest.)                        |
| axe with reduced motion (the map still), and on the poster (save-data)      | 0 violations                                                                                    |
| axe on `/privacy/` and `/terms/`, light and dark, and with the phone menu open | 0 violations                                                                                  |
| Keyboard                                                           | The first stop is the skip link, then the logo and the four anchors, each with a visible focus ring; the time chips work with Enter; the phone menu closes with Escape, returns focus to its button and makes the page behind it `inert` |
| Widths 375, 768, 1440 and 1920 px, on all three pages              | No horizontal scroll                                                                                    |
| 200% text on a 375 px phone, on all three pages                    | No horizontal scroll                                                                                    |
| The footer is last and reaches the bottom of the window            | On `/`, `/privacy/` and `/terms/`, at 1440 x 900, 1440 x 2600 (a short page in a tall window) and 375 x 800 |
| No email on the page                                               | No `@` address and no `mailto:` on the brand page; the privacy policy keeps the contact address (UK GDPR Art. 13) |
| Content with no JavaScript                                         | Every section heading, the poster and every screen is there; nothing is hidden waiting for a script     |
| A jump straight to a section                                       | Everything in view is fully shown within 1.5 s                                                          |
| Strict CSP (`dist-site/_headers`, served on every page)            | No inline style or script in the HTML; the page, the map and its data load under the real header with no violation |
| Third-party requests                                               | None                                                                                                    |
| Fallbacks to the poster                                            | Save-data (even forced), no WebGL, two cores, a software renderer, and the map code failing to load: the poster stays, the map code is never fetched (except the last), there are no chips or pause button, nothing is a dead link |
| Reduced motion                                                     | The map runs as one still frame; nothing reveals; a chip redraws the loop at once                       |
| Lighthouse mobile (3 runs, `docs/perf.md`)                         | Performance 100, accessibility 100, best practices 100, SEO 100; LCP 0.9 s, CLS 0, TBT 10 to 40 ms      |
| First load (HTML + CSS + JS, gzip)                                 | 19 KB (budget 60 KB); the lazy map is 49 KB                                                             |

## Screens

`screens/` holds the page at 1440 x 900 (`f-dl-*` light, `f-dd-*` dark) and 390 x 844 (`f-pl-*` light,
`f-pd-*` dark): the hero, How it works (pinned), Features, Share, Privacy, Pricing, the final call and
the footer, as WebP.

## What was settled while building

- Reduced motion runs the map still, rather than showing the poster, so the chips keep working.
- A step that is not the current one in "How it works" is quieter by colour, not by opacity (opacity
  failed AA contrast).
- The "Dog spots on the map" card is out until there is a real screen with pins (the mock-up used a
  placeholder). Anything drawn from test data (the "Off-lead likely" card, the hero's loop, every
  screen) says it is an example.
- The QR code shows only on desktop (900 px and wider) once the listing is live.
