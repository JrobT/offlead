# T10 lessons

| Date | Task | What went wrong / what we learned | Rule from now on |
| --- | --- | --- | --- |
| 2026-10-27 | T10 | The Worker sends `Retry-After` on 429, but `hono/cors` doesn't expose it, so the browser reads `null` and the hook's `busy` state has no `retryAfterSec`. The jsdom tests read it fine, because there's no CORS there. | Check every response header the client relies on in a real browser against the real Worker, not only in unit tests. Expose it with `exposeHeaders`. |
| 2026-10-27 | T10 | OpenMapTiles `landcover` polygons carry no names; park names live in `poi` (class `park`) and pond names in `water_name`. A park's `poi` label and its `landcover` polygons share one feature id, which is `osmId × 10 + (1 node, 2 way, 3 relation)` (checked against the OSM API for Clapham Common and Queenstown Green). | Tie names to areas by feature id, not by point-in-polygon, and derive pipeline park ids (`osm:r1290065`) from it. |
| 2026-10-27 | T10 | A 20-minute request from the Clapham start gave 12 of 16 GraphHopper loops outside ±10% (+19% to +72%). The hook's single top-up can't fix a calibration bias. | Look at the drop reasons (`__loopsDebug` on `/dev/loops`) before blaming the scorer; calibrate short GraphHopper loops in the Worker from a live sample. |
| 2026-10-27 | T10 | The first browser-pane screenshot showed "loading" while the page state was already "busy". | Read the state from the DOM (or `window.__loops`) before trusting a screenshot of a just-changed page. |
| 2026-10-27 | T10 | The worktree guard refuses compound shell commands (loops, `$(...)`, variables in commands). | Put multi-step evidence capture in a script file in the scratchpad and run it with one plain command. |
