# T02: CI on pull requests

Workflow: `.github/workflows/ci.yml`. Triggers: `pull_request` and `push` to `main`.
Top-level `permissions: contents: read`. `concurrency` cancels superseded runs per ref.

Jobs:

| Job | Steps |
| --- | --- |
| `checks` | pnpm 12.15.0 + Node 22 (pnpm cache), `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test` |
| `e2e` | install Playwright Chromium with deps, `pnpm test:e2e`, upload `apps/web/playwright-report` and `apps/web/test-results` (`if: always()`) |
| `secrets` | `gitleaks/gitleaks-action@v3`, full history (`fetch-depth: 0`), PR comments off |
| `audit` | `pnpm install --frozen-lockfile`, `pnpm audit --audit-level=high` (separate job, so a flaky audit is easy to spot) |

## actionlint (clean run)

Command: `actionlint .github/workflows/ci.yml` (actionlint 1.7.12, Homebrew)

```
(no output)
exit=0
```

## Local command results (worktree, Node 22 / pnpm 12.15.0)

| Command | Result |
| --- | --- |
| `pnpm install --frozen-lockfile` | Done, 404 packages, lockfile unchanged |
| `pnpm lint` | exit 0 (`eslint . --max-warnings=0`) |
| `pnpm format:check` | exit 0, "All matched files use Prettier code style!" |
| `pnpm typecheck` | exit 0 (core, worker, web, pipeline) |
| `pnpm test` | exit 0 (core 3/3, worker 2/2, web 2/2 tests pass; pipeline has no tests, `--passWithNoTests`) |

## Action versions

Checked against GitHub's tags: `actions/checkout@v7`, `actions/setup-node@v7`,
`actions/upload-artifact@v7`, `pnpm/action-setup@v6`, `gitleaks/gitleaks-action@v3`.
Gitleaks v2 is not used: its README says it stops working on GitHub-hosted runners
on 16 September 2026. Major tags only, not commit SHAs.

## Not verified locally (needs a real PR run)

| Acceptance criterion | Status |
| --- | --- |
| A PR with a lint error fails CI; a clean PR passes | Not run. Lint passes locally, so the gate is the same command. Confirm on GitHub. |
| A committed fake secret (`ORS_KEY=...`) is flagged by the secret scan | Not run. gitleaks is not installed locally. Confirm on GitHub. |

## What the Orchestrator must check on GitHub after merge

1. Open a test PR. The `checks`, `e2e`, `secrets` and `audit` jobs all appear and go green.
2. `e2e`: the Playwright install works on `ubuntu-latest`, and the `playwright-report` and `test-results` artifacts upload.
3. Push a deliberate lint error on a test branch. `checks` goes red.
4. Push a fake secret such as `ORS_KEY=abc123...` on a test branch. `secrets` goes red.
5. `gitleaks-action` needs `GITLEAKS_LICENSE` only for organisation repos. This repo is `JrobT/offlead` (personal account assumed). If the job fails with a licence error, add the secret.
6. `audit` may flag advisories at high severity. Check whether that is a real finding or a flake before changing the level.
7. Branch protection: mark `checks`, `e2e`, `secrets` and `audit` as required checks (the Orchestrator sets this).
