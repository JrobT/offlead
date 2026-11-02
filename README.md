# Offlead

Dog-walk loops that fit the time you have, from your front door.

Release 1 is the Android app (Google Play) and a one-page brand site at
[offlead.uk](https://offlead.uk). The hosted web app is retired (SPEC decision
74); the web build still runs for development, e2e tests and inside the
Android app.

- Product spec: [`docs/spec/SPEC.md`](docs/spec/SPEC.md)
- Design system: [`DESIGN.md`](DESIGN.md)
- Deploys, kill switches and the brand site: [`docs/runbook.md`](docs/runbook.md)
- Play release: `tasks/play-release.md` (local only: `tasks/` links to `.git/tasks`, which is not in git)

```bash
pnpm install
pnpm dev          # web app on :5173 (PORT overrides)
pnpm dev:worker   # Worker on :8787 (WORKER_PORT overrides)
pnpm lint && pnpm format:check && pnpm typecheck && pnpm test
pnpm test:e2e     # Playwright, about 25 minutes locally; CI runs it in three shards
pnpm --filter @offlead/web build:site     # brand site into apps/web/dist-site
pnpm --filter @offlead/web preview:site   # serve that build locally
```
