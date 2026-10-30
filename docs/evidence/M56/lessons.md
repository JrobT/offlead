# M56 lessons

| What went wrong / what we learned | Rule from now on |
| --- | --- |
| `overflow-clip-margin` on a box that clips a leaving copy still counts as overflow: at 130% text the sheet's body became scrollable for the 200 ms of a swap. | Clip a transient overlay with `overflow-y: clip` and no margin, and check the scroller's `scrollHeight` mid-animation, not only at rest. |
| A test that clicked a dot and held its transition in the same `evaluate` passed at rest and failed under load: React 19 commits a click on a microtask, so the style read straight after `click()` saw the old state and no transition began. | After a click in page script, wait for the DOM to show the change (a few microtasks, no frame) before holding its animation. |
| A spec named `*-motion.spec.ts` is picked up by the dark and reduced-motion projects' `motion\.spec\.ts` match, running its map loads twice more. | Name a spec for what it covers, and check `playwright.config.ts`'s `testMatch` patterns before naming one. |
| A clone of animated content replays its CSS entrances when it is put back in the page. | A still copy carries `animation: none; transition: none` on everything in it, and loses its ids, test ids, `tabindex` and `data-motion`. |
| MapLibre's paint properties ease on the style's default 300 ms transition, so a value set every frame lags behind itself. | A layer animated frame by frame sets its `*-transition` to `{ duration: 0 }`. |
