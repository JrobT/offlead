# S1 lessons

| What went wrong / what we learned | Rule from now on |
| --- | --- |
| Playwright's `fullPage` screenshot re-lays the page out at its full height, which sent the card's horizontal snap scroller back to its first card (and, through its scroll handler, the layout state too). A real resize keeps the card. | Shoot a horizontal scroller that is not on its first item in the viewport, and check the shot shows the item the state says. |
| `expect.poll(() => scrollLeft % width).toBeLessThan(1)` passed at 0, before a smooth scroll had started. | Wait for the position you expect (`scrollLeft / width` close to the index), never for "snapped somewhere". |
| `highlights.ts` and `Highlights.tsx` side by side broke `tsc` on macOS: `./highlights` resolves to both on a case-insensitive disk (TS1149). | Never name two modules in one folder apart only by case. |
| The share-render goldens are skipped in every project (desktop-light's `testMatch` leaves the spec out, lesson T25). Run explicitly, `teemo-graphic`, `teemo-photo` and `sticker` fail on main, before any S1 change: they predate the code-drawn Teemo. | Prove a renderer refactor by reading the canvas back and hashing it against main (pixel-identical), not by the goldens; the goldens need regenerating (CI `update-share-goldens`) and the project's `testMatch` fixing. |
| `accent`, the app's focus ring, sits on the card's pine at under 3:1. | Controls drawn over the card use the card's own colours, focus ring included (`share-ink` ring with a `share-scrim` halo). |
| On a desktop GPU a whole card renders in about 1 ms, so the draw-in's plate-and-frame saves little there (0.9 ms a frame); the reason for it is that a frame never waits for fonts or rebuilds Teemo's paths, and that the card is rendered once per look. | Measure a "cheaper per frame" claim (here at 1× and 4× throttling) before relying on it; check on the A15 before calling it jank-free. |
