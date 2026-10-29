# GPX lessons

| Date | What went wrong / what we learned | Rule from now on |
| --- | --- | --- |
| 2026-10-29 | The worktree was branched from an older main than the brief's commit, so the api.ts contract differed; found only by checking `git log` against the hash in the brief. | Check `git merge-base --is-ancestor <hash> HEAD` at the start and fast-forward before editing. |
| 2026-10-29 | A dark-mode screenshot taken right after `emulateMedia` caught the colour transition: the buttons looked washed out. | Wait for transitions (or the settled theme) before a theme screenshot, and check against another element that is known good. |
| 2026-10-29 | The plugin's 24 MB single-call cap would have broken "export all walks" after roughly 80 walks, silently for a backup feature. | Size a file feature by a year of use (about 80 MB of GPX), not by the demo. Write big files in pieces. |
| 2026-10-29 | `pnpm build` can't run while foreign branches break the api.ts contract (tsc, then rolldown "Missing export"). | For the Android build check, stub the missing export temporarily and revert it with `git checkout`, and say so in the report. |
