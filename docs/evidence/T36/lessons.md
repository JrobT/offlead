# T36 lessons

| Date | Task | What went wrong / what we learned | Rule from now on |
| --- | --- | --- | --- |
| 2026-10-30 | T36 | An e2e dialog test hung with "body intercepts pointer events". The walking specs hold the page clock with `clock.pauseAt`; react-aria draws a modal on a frame, and a held clock never gives it one, so the overlay stayed at opacity 0 over the page. | `page.clock.resume()` before opening a react-aria dialog in a held-clock test; use `runFor` only to settle the map. |
| 2026-10-30 | T36 | The first "place on the map" picture showed no pin: a place dropped at the walker's position sits under the position dot, which draws above it. | Take a pin's picture away from the dot (press and hold elsewhere), and look for the glyph, not just a coloured blob. |
| 2026-10-30 | T36 | Bumping the Dexie version changes the IndexedDB version number (Dexie 2 is IndexedDB 20), which `j2-walking.spec.ts` asserted. | After a schema bump, `git grep "version: 20"` in the e2e; the upgrade test of an old database is the real check. |
| 2026-10-30 | T36 | An e2e "nothing was sent" check that listed every request failed on basemap tile reads. | Assert on what must not happen (any non-GET, anything to the Worker), not on "no requests". |
| 2026-10-30 | T36 | A press-and-hold's point can move while it is held, because the camera follows the walker. | Resolve the held point with `map.unproject` at the time it fires, not from the event at the start. |
