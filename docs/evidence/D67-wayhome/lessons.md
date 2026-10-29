# D67 way home: lessons

| What went wrong / what we learned | Rule from now on |
| --- | --- |
| Under `page.clock.install`, Motion fades never reached opacity 1 in walking-screen screenshots: Motion times its WAAPI animations on the page's (fake) clock, the browser plays them on the real one. Playwright's `toBeVisible` ignores opacity, so tests passed while the screenshots had no card (the older `walking-200pct-off-route` evidence has the same gap). | Before an evidence screenshot on a fake-clock page, run `document.getAnimations().forEach(a => a.finish())`, then look at the picture. |
| Switching to dark with `emulateMedia` while the context was offline left the dark map blank. | Go back online before a theme switch that reloads the map style, and let tiles load (real time) and draw (fake clock) before the screenshot. |
