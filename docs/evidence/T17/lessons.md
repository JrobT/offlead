# T17 lessons

| Task | What went wrong / what we learned | Rule from now on |
| --- | --- | --- |
| T17 | The no-raw-hex test blocks colour literals everywhere except `tokens.css`, but a share card must keep the same colours in dark mode (the image leaves the app), and `--ol-primary` turns mint in dark. | Added theme-independent `--ol-share-*` tokens to `tokens.css` and read them with `getComputedStyle`. A minifier can rewrite `#ffffff` to `#fff` or a name, so normalise colours before building `#rrggbbaa` strings. |
| T17 | `rgb(`/`rgba(` strings are flagged by the no-raw-hex test, and canvas gradients need alpha colours. | Build alpha colours by appending two hex digits to a `#rrggbb` token. |
| T17 | White text on a bright photo was weak even with the DESIGN.md bottom gradient, because the stats-hero layout put the stats in the middle; reviewers also found the photo-card top weak. | Put heavy text where the gradient is, add a token-driven top scrim and a text shadow, and test legibility with a deliberately bright sample photo at 360 px as well as full size. |
| T17 | Playwright's `toHaveScreenshot` names files per platform and project, which breaks a shared golden; and goldens rendered on macOS will not match ubuntu CI. | Compare canvas output in-page against committed PNGs after downscaling both to 540 x 960, run in one project only, and render the committed goldens on ubuntu with a manual workflow when Docker is not available locally. |
| T17 | `jsx-a11y` rejects `tabIndex` on a non-interactive `group`. | A swipeable preview that also takes arrow keys is a `role="slider"` with `aria-valuetext`, plus a row of chips as the plain way to pick a layout. Give the slider and the chip group different names. |
| T17 | Radio inputs in the UI kit's Segmented are covered by their label, so Playwright's role click times out. | Click the `label` in e2e tests for Segmented. |
| T17 | React 19 does not wire `onCancel` on a file input (the non-bubbling `cancel` event), so a closed picker was silently ignored until a unit test caught it. | Listen to `cancel` with `addEventListener` on the input. |
| T17 | A Vitest dynamic-`import()` mock was bypassed on a later call in one test (the real module loaded). | Cache the lazy renderer promise in the composer (one `import()` per page, as the browser does anyway). |
| T17 | A reviewer's privacy point: the route shape near the start and end shows where someone lives, and a start dot marks it. | Cards and stickers trim the first and last 200 m of the route and draw no start marker, by default. |
| T17 | Decoding a 12 to 48 MP photo at full size holds hundreds of MB. | Decode user photos with `resizeHeight` at the card height and `imageOrientation: 'from-image'`; test with an EXIF-rotated fixture. |
| T17 | The worktree guard refuses long compound shell commands (heredocs, chained git). | Write files with the Write/Edit tools and keep shell calls short and separate. |
| T17 | Running the whole e2e suite with `EVIDENCE_TASK=T17` wrote other specs' screenshots into my evidence folder. | Run only the specs you own with `EVIDENCE_TASK`, or delete the strays before committing. |
| T17 | Dev pages rely on T7's registry, which is not in every branch. | Test with a temporary local shim, never commit it, and say so in the report. |
