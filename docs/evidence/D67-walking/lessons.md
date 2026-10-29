# D67 walking: lessons

| What went wrong / what we learned | Rule from now on |
| --- | --- |
| After `page.clock.pauseAt`, a screenshot helper that waits two `requestAnimationFrame`s, and axe, never finished: both run on the page's timers, which the paused fake clock holds. | On a paused fake clock, move the clock (`clock.runFor`) instead of waiting for frames, and `clock.resume()` before axe. |
| A draft seeded into IndexedDB after the app had loaded `/` was invisible to the walking screen: home had already looked, found none and written the "no draft" hint to localStorage. | When an e2e seeds a draft after the app has run, also set `offlead.walking.draft` to its id. |
| A unit-test stem that approached the loop alongside its last corner joined it mid-loop (more than `joinSnapM` from either end), so progress counted from there and "done" came 113 m early. | Build synthetic approaches straight out from the loop, away from its own lines, and assert where the join happened before asserting on progress. |
