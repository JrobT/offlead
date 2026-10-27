# T02 lessons

| Date | Task | What went wrong / what we learned | Rule from now on |
| --- | --- | --- | --- |
| 2026-10-27 | T02 | gitleaks-action v2 uses Node 20, which GitHub removes from runners on 16 Sept 2026. | Use `gitleaks/gitleaks-action@v3` (Node 24). Check each action README for runtime and input changes before pinning. |
| 2026-10-27 | T02 | `cache: pnpm` in `actions/setup-node` only works after `pnpm/action-setup` has put pnpm on PATH. | Keep the `pnpm/action-setup` step before `actions/setup-node` in every job. |
| 2026-10-27 | T02 | `pipeline` has no test files, so `pnpm test` only passes because of `--passWithNoTests`. | Keep that flag until the package has tests. Don't remove it without checking. |
