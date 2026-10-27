# Lessons log

Reread at the start of every task. Add an entry whenever a review or
evidence capture turns up something wrong.

| Date | Task | What went wrong / what we learned | Rule from now on |
| --- | --- | --- | --- |
| 2026-10-27 | T00 | The `temurin` cask needs sudo (a pkg installer), so it can't install unattended. | Use the `openjdk@21` formula; `JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home`. |
| 2026-10-27 | T00 | Android Studio's bundled JBR is Java 25, which is too new for safe Gradle builds. | Always build Android with Java 21 (above), never the Studio JBR. |
| 2026-10-27 | T00 | `adb` isn't on PATH. | Use `~/Library/Android/sdk/platform-tools/adb`, or add it to PATH in the scripts. |
| 2026-10-27 | Spec | The first Teemo sketch (code-drawn SVG) was rejected as low quality. | Character art is drawn by the founder and animated in Rive; never ship code-drawn mascot art. |
| 2026-10-27 | T01 | typescript-eslint 8.72 supports TS < 6.1 only; `@cloudflare/vitest-pool-workers` 0.23 needs Vitest 4.1; `eslint-plugin-jsx-a11y` supports ESLint ≤ 9. | Pinned TS 6.0.3, Vitest 4.1.12, ESLint 9.39.5. Check peer dependencies (`npm view <pkg> peerDependencies`) before pinning any tool. |
| 2026-10-27 | T01 | pnpm 12 blocks install scripts by default (`ERR_PNPM_IGNORED_BUILDS`). | Add a package to `allowBuilds` in `pnpm-workspace.yaml` only when it truly needs a build step (esbuild, workerd so far). |
| 2026-10-27 | T01 | The "mobile-dark" screenshot was white because there are no tokens yet; a dark project proves nothing without dark styles. | From T6 on, review every dark screenshot as genuinely dark. A white dark-mode screenshot is a failure. |
| 2026-10-27 | T02 | `grep -c` exits 1 when the count is 0, which silently stopped an `&&` chain after the commit had already run. The real state was only clear after checking `git log`. | Never put a "check" command that can legitimately return non-zero in the middle of an `&&` chain; verify state with `git log` / `git status` afterwards. |
| 2026-10-27 | T02 | Setting the pnpm version in both `pnpm/action-setup` and `packageManager` risks a "multiple versions" failure. | CI takes the pnpm version from `packageManager` only. |
| 2026-10-27 | T03 | The Orchestrator ran `pkill -f workerd`, which could kill other agents' Workers. | Stop processes by port (`lsof -ti tcp:<port> \| xargs kill`), never by name. |
| 2026-10-27 | W1 | Agent worktrees are created under `.claude/worktrees/` inside the repo. | `.claude/` is git-ignored; never `git add -A` without checking `git status` first. |
| 2026-10-27 | T01/T06 | pnpm 12 enforces a minimum release age, and quietly wrote `minimumReleaseAgeExclude` entries for the very fresh versions we pinned (typescript-eslint 8.72.1, wrangler 4.153.0, motion 14.7.0, ...). That bypasses its supply-chain protection. | Pin versions that are at least 3 days old (`npm view <pkg> time`). Never add release-age exclusions. The Orchestrator re-pins and removes the existing exclusions after the W1 merges. |
| 2026-10-27 | T03 | The openrouteservice host `api.openrouteservice.org` is deprecated in favour of `api.heigit.org/openrouteservice` (same key, same quota, no trailing slash). | Always check a provider's current base URL before wiring it. |
| 2026-10-27 | Merge | ESLint scanned the agent worktrees under `.claude/` (3,550 errors from another branch's build output). | `.claude/**` is in the ESLint and Prettier ignores. Run the gate on `main` after every merge. |
| 2026-10-27 | T06 | Reviews caught that `MotionConfig` lived only on the gallery page, and that a library default (`motion.span`) would push the shell over budget. | Global providers go in `main.tsx`. Measure bundle cost before adopting a library API. |
| 2026-10-27 | Orchestrator | `pnpm build` at the root ran the pipeline package's `build` script, which started a full UK tile build (10+ min, 2 GB download). | Data jobs are named `data:build`, never `build`. Root `build` only builds shippable code. |
| 2026-10-27 | Orchestrator | One e2e run reported 43 passed of 56 after a stopped run left a dev server behind. Three later runs passed 56/56 and 112/112. | Always compare the passed count with `playwright test --list`, and free the port before an e2e run. |
| 2026-10-27 | Orchestrator | Re-pinning under a new release-age policy failed until the lockfile was regenerated, because pnpm verifies existing lockfile entries first. | To raise the release-age bar: re-pin direct dependencies, delete `pnpm-lock.yaml`, install, then run the full gate, build and e2e. |
| 2026-10-27 | T05 | Android WebView freezes the page 300 s after the screen goes off: GPS callbacks queue, but IndexedDB and timers stall. | On Android, walk logic is driven by location events, and persistence happens natively. Never rely on page timers or IndexedDB during a walk. |
| 2026-10-27 | T04 | Deny-listing `park` classes let heritage and protected areas count as green; a Greenwich street loop scored 100%. | Classify green with an explicit allowlist, pinned by a test with real tiles. |
| 2026-10-27 | Orchestrator | Downgrading wrangler for the 3-day rule pulled in a vulnerable undici (high), and CI's audit job caught it. I'd only checked CI's overall status after earlier pushes, not after this one. | After every push, check `gh run list` until it is green. When an age rule forces an older parent, patch vulnerable transitive dependencies with a pinned `overrides` entry, which must also be at least 3 days old. |
