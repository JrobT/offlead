# T03 lessons

| Date | Task | What went wrong / what we learned | Rule from now on |
| --- | --- | --- | --- |
| 2026-10-27 | T03 | The ORS routing-options docs page headings the round-trip option as `options.round-trip` (hyphen), while ORS's API and our brief use `round_trip` (underscore). Without a key the live API rejects with "Authorization field missing" before it looks at the body, so it can't be checked offline. | Keep the key name in one place (`ors.ts`). On the first real call, confirm `round_trip` returns a loop; if ORS answers 400 with an unknown-option error, switch to `round-trip`. |
| 2026-10-27 | T03 | `ApiErrorCode` has no value for "server misconfigured", so the missing-key 500 uses `upstream_error` with a clear message. | If the client needs to tell this apart, the Orchestrator adds an `internal` or `misconfigured` code to `api.ts`. |
| 2026-10-27 | T03 | Cache key per the spec ignores `excludeSeeds`, so a shuffle would get the same cached loops back. | Shuffles (`excludeSeeds` non-empty) bypass the cache and never overwrite the base entry. |
| 2026-10-27 | T03 | Caching a result after a burst of upstream 429s would pin a degraded (e.g. 2 of 6) set for 24 h. | Only cache when no request failed upstream. |
| 2026-10-27 | T03 | A cached entry must be valid for everyone in the same key cell. Asking ORS from the raw start/target would make a cached loop start up to ~80 m from a later user's start. | Ask ORS from the snapped start and bucketed length; the loop starts at the snapped point (<= ~80 m from the user). The client should draw a short connector or accept it. |
| 2026-10-27 | T03 | In the worktree sandbox, compound shell commands (`&&` chains with redirects, heredocs, `git -C`) are refused, and `sed -i` on macOS needs `-i ''`. | Use the Write/Edit tools for files and plain single commands for the shell. |
| 2026-10-27 | T03 | Killing the listener on :8790 leaves `pnpm dev`, wrangler and a second workerd running. | Stop wrangler by killing its parent `pnpm dev` process tree, then check `pgrep -fl "port <slot>"`. |
