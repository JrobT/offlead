# T17 lessons

| Task | What went wrong / what we learned | Rule from now on |
| --- | --- | --- |
| T17 | The no-raw-hex test blocks colour literals everywhere except `tokens.css`, but a share card must keep the same colours in dark mode (the image leaves the app), and `--ol-primary` turns mint in dark. | Added theme-independent `--ol-share-*` tokens to `tokens.css` and read them with `getComputedStyle`. A minifier can rewrite `#ffffff` to `#fff` or a name, so normalise colours before building `#rrggbbaa` strings. |
| T17 | `rgb(`/`rgba(` strings are flagged by the no-raw-hex test, and canvas gradients need alpha colours. | Build alpha colours by appending two hex digits to a `#rrggbb` token. |
| T17 | White text on a bright photo was weak even with the DESIGN.md bottom gradient, because the stats-hero layout put the stats in the middle. | Put heavy text where the gradient is. Add a soft text shadow on the photo style. Test legibility with a deliberately bright sample photo. |
| T17 | Playwright's `toHaveScreenshot` names files per platform and project, which breaks a shared golden. | Compare canvas output in-page against committed PNGs with a per-channel tolerance, and run it in all four projects so a dark-mode leak would fail. |
| T17 | `jsx-a11y` rejects `tabIndex` on a non-interactive `group`. | A swipeable preview that also takes arrow keys is a `role="slider"` with `aria-valuetext`, plus a row of chips as the plain way to pick a layout. |
| T17 | Radio inputs in the UI kit's Segmented are covered by their label, so Playwright's role click times out. | Click the `label` in e2e tests for Segmented. |
| T17 | The worktree guard refuses long compound shell commands (heredocs, chained git). | Write files with the Write/Edit tools and keep shell calls short and separate. |
| T17 | Dev pages rely on T7's registry, which is not in this branch. | Test with a temporary local shim, never commit it, and say so in the report. |
