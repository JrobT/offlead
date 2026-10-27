# T07 lessons

| Date | Task | What went wrong / what we learned | Rule from now on |
| --- | --- | --- | --- |
| 2026-10-27 | T07 | The router, Dexie, React Aria and Phosphor together took the shell from 96 KB to 172 KB gzip, over the 150 KB budget. Dexie alone was 31 KB. | Measure the shell after adding any library (`pnpm build`). Load Dexie with `import('./db/schema')` after first render rather than statically, and keep static imports out of the shell chunk. |
| 2026-10-27 | T07 | The first-paint theme can't wait for IndexedDB, so the "no flash" requirement needs a synchronous source. | Mirror the theme to localStorage (`offlead.theme`) for an inline `<head>` script; Dexie stays the source of truth and corrects the mirror on boot. A CSP added in T27 must allow (hash) that inline script. |
| 2026-10-27 | T07 | In dev, Vite injects CSS from JavaScript, so a paint-timing test of "no flash" proves nothing there. | Test no-flash by blocking `main.tsx` and checking `data-theme` is already set, which proves it came from the inline script alone. |
| 2026-10-27 | T07 | An e2e screenshot caught the segmented thumb mid-slide (200 ms), which looked like a bug. | Wait for transitions to finish before capturing evidence, and look at the picture before trusting it. |
| 2026-10-27 | T07 | At 200% text the tab bar's pill touched the screen edge: the bar had a fixed 64 px with no padding. | Use `min-height` plus padding for bars that hold text, then check the 200% screenshot. |
| 2026-10-27 | T07 | `import.meta.glob` plus a build-time flag (`import.meta.env.DEV \|\| VITE_DEV_PAGES`) cleanly keeps dev pages out of production: no chunks are emitted. | Verify exclusions in `dist/` and with a `vite preview` check, not only with a unit test. `VITE_DEV_PAGES=true pnpm android:sync` puts dev pages in a device build. |
| 2026-10-27 | T07 | A substring test for "Oops" matched "l**oops**" in "Teemo's sniffing out loops". | Use word boundaries (`\boops\b`) in copy checks. |
| 2026-10-27 | T07 | macOS `sed -i` needs a backup-suffix argument; the commands failed with "unescaped newline". | Use Python or the Edit tool for in-place edits, not `sed -i`. |
| 2026-10-27 | T07 | Playwright writes screenshots from every spec into `docs/evidence/<EVIDENCE_TASK>/`, so the T5 and T6 specs filled the T07 folder with their own images. | After an evidence run, delete files that don't belong to your task before writing the README. |
