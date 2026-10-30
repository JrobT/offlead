# A1: accessibility pass over the whole app (WCAG 2.2 AA)

The audit itself, with every finding, its criterion, severity and fix, is
[`docs/audits/accessibility.md`](../../audits/accessibility.md) ("Pass A1"). This folder holds
the before and after screenshots and the lessons.

Measured with `apps/web/e2e/a11y-audit.spec.ts` (`A11Y_AUDIT=1`, dev server on port 5174,
Chromium, Pixel 7 profile at 375 px, desktop at 1280 px). Locations are London fixtures
(Clapham Common). The A15 was not used: it was not attached when the pass started, and the
orchestrator then took it for the pre-deploy check; TalkBack is a manual check for the owner
(the list is in the audit).

| File | What it shows | What was fixed after looking |
| --- | --- | --- |
| `static-header-375-200--before.png` | The static privacy page at 375 px and 200% text, before: "offlead", Privacy and Terms on one line, Terms cut off at the right edge (the page is 405 px wide) | `.bar` and its `nav` wrap (`site.css`): the links go under the wordmark |
| `static-header-375-200--after.png` | The same after the fix: the links on their own line under the wordmark, nothing off screen (375 px) | — |
| `terms-heading-320-200--before.png` | The in-app terms at 320 px and 200% text, before: "responsibility" in the h2 is wider than the screen, so the page scrolls sideways by 4 px | `overflow-wrap: break-word` on `body` (app and static pages): only a word longer than its line breaks |
| `terms-heading-320-200--after.png` | After: the word breaks at the edge, nothing scrolls sideways | — |
| `focus-on-card-pill--light.png`, `--dark.png` | Keyboard focus on "Add a photo" on the share card: a white ring on a dark halo, clear on the green card and on a photo | Nothing: the audit's ring measure reported 1:1 because it reads the element's own background, not the canvas and the halo |
| `moment-tab-switch__m-light-100.png` | Walk to Walks from the keyboard, 120 ms into the View Transition: Walk fading out under Walks; focus is already on the h1 "Walks" | — |
| `moment-dialog-open__m-light-100.png` | "Delete all data?" 90 ms into its entrance: dialog scaling and fading in, the focus ring already on "Keep my walks" | — |
| `moment-shuffle-swap__m-light-100.png` | Shuffle, 120 ms in: the old cards blurring out (an `aria-hidden`, `inert` ghost) as the new ones arrive; focus stays on Shuffle | — |
| `moment-options-panel__m-light-100-reduced.png` | The loop options panel opening under reduced motion: a fade only, no scale | — |
| `moment-intro-step__m-light-200.png` | Intro step 2 sliding in at 200% text; focus on its h1 | — |
| `moment-places-row-leaves__m-dark-100.png` | Dark, a place deleted: its row fading while its space closes (the row is `inert`); focus then lands on "My places" | Before the fix focus stayed on `<body>` (A1-S3) |
