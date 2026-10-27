| Date | Task | What went wrong / what we learned | Rule from now on |
| --- | --- | --- | --- |
| 2026-10-27 | T06 | `outline-none` in Tailwind 4 sets `--tw-outline-style: none`, so a later `outline-2` draws nothing and the focus ring silently disappears. | Pair every ring with `outline-solid` and assert the computed outline in e2e, not just a class name. |
| 2026-10-27 | T06 | Tailwind 4 transforms use the individual `translate`, `scale` properties, not `transform`. | Read `getComputedStyle(el).translate` when testing press effects. |
| 2026-10-27 | T06 | Hiding a loading label with `visibility: hidden` removes the button's accessible name (axe `button-name`). | Use `opacity-0` to hide text that must still name the control. |
| 2026-10-27 | T06 | The pointer-state data attributes from react-aria (`data-hovered`, `data-pressed`, `data-focus-visible`) can be targeted with a Tailwind `@custom-variant` that also matches a `data-demo` attribute, so the gallery shows every state without JS hacks. | Use the `hov:`, `press:` and `focusring:` variants in `global.css` for all interactive components. |
| 2026-10-27 | T06 | Raw token vars named like Tailwind theme keys (`--color-bg`) would self-reference under `@theme inline`. | Raw tokens are `--ol-*` on `:root`; `@theme inline` maps `--color-*` and friends to them. Never write hex outside `tokens.css`. |
| 2026-10-27 | T06 | Full-page screenshots of the gallery are 18,000px tall and unreadable when reviewed downscaled. | For review, screenshot in 1,800px slices at 1x with a small script, and wait for the lazy page heading before measuring height. |
| 2026-10-27 | T06 | Shell commands with heredocs or `$(...)`/loops can be refused in a worktree-isolated agent. | Create files with the Write tool and keep shell commands simple and separate. |
| 2026-10-27 | T06 | RTL does not auto-clean up without Vitest globals. | Call `afterEach(cleanup)` in each component test file. |
