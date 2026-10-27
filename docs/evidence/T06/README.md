# T06 evidence: design tokens, fonts and base UI kit

Captured with `EVIDENCE_TASK=T06 PORT=5175 pnpm test:e2e` (4 projects:
mobile-light, mobile-dark, mobile-reduced-motion, desktop-light). Each shot
is suffixed `--<project>`. Playwright videos and traces are kept locally
(`apps/web/test-results`), not in git.

| File | What it shows | Fixed after reviewing it |
| --- | --- | --- |
| `dev-ui--*.png` | Full `/?dev=ui` gallery: in-context loop card, primary, secondary and quiet buttons in default / hover / focus-visible / pressed / disabled / loading, chips (incl. selected with lip), segmented toggle, badges, 7-size type scale, colour swatches with live values, radius / lip / spacing. The dark shot is genuinely dark (`#0C1410`), pine becomes mint `#86DCA8`, the lip is `#4FA877`. | See deviations 1 to 6 below. |
| `dev-ui-200pct--*.png` | The same page with root `font-size: 200%`. No horizontal scroll; everything wraps. | Deviations 4 and 5. |
| `button-pressed--*.png` | Primary button held down with the mouse: moved down 4px, lip gone (hover fill because the pointer is still over it). Asserted in the test (`translate: 0 4px`, no lip shadow). | None needed. |
| `button-focused--*.png` | Primary button focused by keyboard: 2px berry ring with a 2px gap (asserted: solid, 2px, offset 2px). | Deviation 1. |
| `scaffold--*.png` | The T01 scaffold page, now in Figtree / Nunito on the token colours. | None needed. |

## Deviations found in review, and fixed

1. **Focus ring was not drawn.** `outline-none` set Tailwind's
   `--tw-outline-style` to `none`, so `outline-2` rendered no ring. Added
   `outline-solid` to the focus variant; the e2e test now asserts the
   computed outline (solid, 2px, 2px offset).
2. **Loading buttons had no accessible name** (axe `button-name`). The label
   was hidden with `visibility: hidden`; it is now `opacity-0`, so the
   name stays and the width is kept.
3. **Pressed-state check read the wrong property.** Tailwind 4 uses the
   `translate` and `scale` properties, not `transform`; the test reads
   `translate`.
4. **Theme switcher overflowed at 200% text** (minimum width 96px per
   segment). Segments now flex, with a 72px minimum in pixels and 16px
   padding.
5. **Estimate badge wrapped onto two lines at 200%.** Badges are now
   `whitespace-nowrap`, so a whole badge wraps instead.
6. **Colour values showed in lower case** (the CSS minifier rewrites them).
   Shown in upper case in the swatches to match DESIGN.md.
7. **Spacing row overflowed at 375px**; it now wraps.

## Compared with the moodboard (Friendly Field)

Matches: pine primary with a darker 4px lip, 16px button radius, pill
chips with a lip when selected, rounded Nunito headings and Figtree body,
berry accent for the estimate and the focus ring, surface-filled cards with
no border or shadow, generous 24 to 32px gaps, and a dark theme with
mint primary.

Open points for the founder:

- The segmented thumb (`bg` on `surface`) is a very low-contrast shape in
  light mode, as DESIGN.md specifies. Selection is also shown by text
  colour. If you want a stronger thumb, DESIGN.md needs a border token.
- The disabled primary (`surface` fill on a `bg` page) is faint by design
  (disabled controls are exempt from contrast rules).
- Nunito and Figtree ship as variable fonts with the weight range clamped
  (800 to 900, 400 to 600), so no separate per-weight files exist.
- Phosphor icons are not installed yet; no icons are used in T06.

## Round 2: review fixes (after the Sonnet and Opus reviews)

DESIGN.md changed (dark hovers lighten; new `segment-thumb` token), so `main`
was merged first. Screenshots were recaptured and the dark ones read in
slices.

| # | Fix | Evidence |
| --- | --- | --- |
| 1 | `motion` pinned to 14.6.0 (14.7.0 was inside the release-age window). The four 14.7.0 lockfile entries were replaced; `pnpm-workspace.yaml` has no new exclusions. | `pnpm install` passes the supply-chain check. |
| 2 | `<MotionConfig reducedMotion="user">` moved to `src/main.tsx` around `<Screen/>` and removed from DevUi. Component test checks the wiring and that every component's transition is `motion-reduce:transition-none`. | `ui.test.tsx` |
| 3 | `surface-hover` and `primary-soft-hover` mix toward `text` (4% and 6% light, 8% dark, so dark lightens). Dark chip hover and secondary hover are visibly lighter; quiet hover is an underline. E2E asserts hover differs from default and is lighter in dark. | `dev-ui--mobile-dark.png` (Chips, Secondary) |
| 4 | Segmented uses `segment-thumb` plus a 1.5px `border-strong` border, and slides a CSS `transform` over 200ms (`ease-out`, no transition under reduced motion). `motion` is no longer imported by any component. Arrow keys still work via React Aria (tested). | `dev-ui--mobile-dark.png` (Segmented toggle) |
| 5 | Disabled and selected chip: compound override makes the label `text-disabled` on `surface`. New gallery cell and e2e check. | `dev-ui--mobile-dark.png` (Chips) |
| 6 | `ref` props on Button, Chip, ChipGroup and Segmented; Badge extends `ComponentProps<'span'>`. `ui.test.tsx` has typed usage that fails `tsc` if refs or aria props break. | `pnpm typecheck` |
| 7 | Focus ring gap: nothing in the component paints under it. The white seen earlier was the sticky gallery header overlapping a button scrolled to the top. The close-up now scrolls the button to the centre, and an e2e test samples the gap pixel and asserts it equals the `surface` colour in all four projects. | `button-focused--*.png` |
| 8 | Loading dots sit in a React Aria indeterminate `ProgressBar` named "Loading" (tested). Caveat: ARIA treats a button's children as presentational, so some screen readers may still read only the button label; the button also has `aria-disabled`. | `ui.test.tsx` |
| 9 | `no-raw-hex` scans all of `src` except `styles/tokens.css` and test files, strips comments, ignores `&#...;` and `href="#..."`, and flags `rgb()`, `hsl()`, `oklch()` (and similar) and `0x` colour literals. It has its own unit tests. | `no-raw-hex.test.ts` |
| 10 | Segments use `px-space-3` with equal-width columns and no fixed minimum (a rem minimum made three segments overflow at 200%). The gallery theme switcher label "System" is now "Auto" so it fits at 200% text. | `dev-ui-200pct--*.png` |
| 11 | Off-token spacing replaced by tokens (`gap-space-1`, `py-space-1`, `size-space-2`, `translate-y-space-1`, and named `control`, `touch`, `chip`, `segment` heights). One `demo` prop on every component. | Code |
| 12 | `index.html` has light and dark `theme-color` metas, with `media` queries. | Code |

Notes: Chrome snaps the computed 1.5px thumb border to whole device pixels
(1px at 1x), so the e2e test asserts 1 to 1.5px. Built main chunk:
`index-*.js` 311.7 kB, 95.2 kB gzip; the gallery chunk is lazy (24.7 kB gzip).
