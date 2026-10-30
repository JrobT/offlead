# M0 lessons

| What went wrong / what we learned | Rule from now on |
| --- | --- |
| The a11y audit's contrast check (and our own reasoning about it) reads an element's background by walking up its ancestors. A chip whose selected fill was drawn by a child layer (to let the fill "grow") would have reported `surface` behind `on-primary` text. | Keep a control's state colour on the control itself; animate a pop as a transform of the control (a Web Animation), not as a fill drawn by a child. |
| A 16 px tick beside a label at 200% text looked like a speck and sat far from a wrapped label. | Size marks that sit in text in `em`; give a wrapping label its own box beside its mark. |
| `boundingBox()` is relative to the viewport, so `mouse.down()` on a row below the fold pressed nothing and the press test read `scale: none`. | `scrollIntoViewIfNeeded()` before driving the mouse at a box. |
| `page.clock.install()` starts at the real time, so `pauseAt` an earlier fixed date throws "Cannot fast-forward to the past". | Install the clock with an explicit `time`, then pause at a later one. |
| Playwright's fake clock fakes `requestAnimationFrame`, so motion that waits on a frame stalls on a paused clock (Motion's, react-aria's dialogs); CSS transitions and Web Animations do not: their `finished` follows the document timeline. | Detect "settled" from `getAnimations()` and `finished` (or `transitionend`), never from rAF or timers; `e2e/motion-support.ts` `settled()` waits that way. |
| Tailwind utilities sit in a later cascade layer than `components`, so a `transition-*` utility on an element replaces the shared `ol-press` transition entirely. | An element with `ol-press` (or any shared motion class) carries no `transition-*` utility. |
| A worktree-isolated builder cannot `preview_start` a dev server: it wants the main checkout's `.claude/launch.json`. | Start Vite with Bash on the slot's port, in the background, and stop it by PID. |
