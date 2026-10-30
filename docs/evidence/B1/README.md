# B1: the PropaApps mark

A quiet maker's mark: a rounded-square tile with a "P" knocked out, then "PropaApps", in
`text-muted`, drawn from one file of path data (`apps/web/src/ui/propaAppsMarkArt.ts`). Offlead
stays the app's name. It closes Settings, the in-app Privacy and Terms pages, and the static
landing, privacy and terms pages. DESIGN.md section 6 has the spec ("PropaApps mark (B1)").

All screenshots are 375 px wide at 2x (the mark sheet at 3x), from the dev server (`vite`,
port 5176). The dev server adds a "Developer pages" link to Settings that production builds
leave out. 100%, 130% and 200% text is `html { font-size }`, the way `shell.spec.ts` does it.

| File                                                       | What it shows                                                                                       | What I fixed after looking                                                                                                                                                      |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mark-sizes--light.png`, `mark-sizes--dark.png`            | The mark at 16, 20, 24 and 48 px on `bg` and `surface`, the made-by line, and beside "offlead"      | First pass was weight 800: heavy next to the app's own wordmark. Redrawn at 700 with a smaller "P" in the tile (12.5 of 24 units) so it is lighter and reads as a signature     |
| `settings--{light,dark}--{100,130,200}.png`                | The end of Settings: "Offlead is made by" and the mark under "Your data"                            | At 200% the line wraps and the mark drops under the text, left aligned, nothing clipped. The first capture scrolled the document too and showed a blank page: script fixed, not the app |
| `privacy-in-app--{light,dark}--{100,130,200}.png`          | The end of the in-app privacy page: the same line after "Changes to this policy"                    | Nothing: spacing (`space-6` above) and colour were right the first time                                                                                                         |
| `privacy-static--{light,dark}--{100,130,200}.png`          | The static, no-script privacy page footer: links, then the line and mark as inline SVG              | Nothing                                                                                                                                                                         |
| `landing-static--{light,dark}--{100,130,200}.png`          | The static landing page footer: links, map credits, then the line and mark                          | Nothing                                                                                                                                                                         |

## Checked

- Mark height is 20 px at 100% text, 26 px at 130% and 40 px at 200% (it is sized in rem), on
  Settings, the in-app privacy page and the static landing page (`pages.spec.ts`).
- Colour is `text-muted` (7.1:1 on `bg` in light, 8.5:1 in dark; 6.6 and 7.6 on `surface`), from
  DESIGN.md section 1. No hex value is in the mark (`no-raw-hex` and `PropaAppsMark.test.tsx`).
- The static pages built by `vite build` hold the SVG inline, have no `<script>`, no `style`
  attribute and no request to another origin; the CSP in `_headers` is unchanged
  (`pages.spec.ts`, and a look at `dist/privacy/index.html`).
- Accessibility: one image named "PropaApps" in each placement, so a screen reader says "Offlead
  is made by PropaApps" once; `decorative` hides it where visible text says the name. axe is clean
  in light and dark on all five pages (`pages.spec.ts`). The audit driver
  (`A11Y_AUDIT=1 ... e2e/a11y-audit.spec.ts`, now with `privacy-in-app` and `terms-in-app`) found
  no violation on Settings, privacy or terms across 100%, 200%, 320 px at 200%, reduced motion and
  text spacing, light and dark.
- First load stays at 147.3 KB gzip (limit 150). The mark is a lazy 2.6 KB gzip chunk shared by
  Settings and the legal pages; `bundleBudget.test.ts` now fails if "Offlead is made by" (which
  sits with the path data) reaches the first load.

## Not done

- No app version in the About line: the web app has none to read (`apps/web` is `0.0.0`; the
  version is only in the Android Gradle config), so I did not add one.
- The static pages' header ("offlead" with Privacy and Terms) overflows a 375 px screen by 14 px
  at 200% text. That was there before B1 (checked with the mark's line removed); left for A1.
