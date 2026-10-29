# Lessons (D67)

| What went wrong / learned | Rule |
| --- | --- |
| The worktree started at an older commit than the one named in the brief (`ab1eb26` against `60f0e1f`). | Check `git log -1` against the commit in the brief first; fast-forward with `git merge --ff-only`. |
| A first success screenshot of "postcode found" was blank: the loops screen it navigates to was still loading the map. | A screenshot of a navigation is only evidence after something has rendered; capture the state before the click and the error state instead. |
| `pnpm --filter @offlead/web lint` is not a script; pnpm ran a system `lint` binary. | Lint with `pnpm exec eslint apps/web --max-warnings=0` from the root. |
| Removing a dependency touches generated Android files (`capacitor.settings.gradle`, `capacitor.build.gradle`) that point into `node_modules/.pnpm/...`. | When a Capacitor plugin goes, edit those two files and its ProGuard block, or the next Android build fails. |
