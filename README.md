# Offlead

Dog-walk loops that fit the time you have, from your front door.

- Product spec: [`docs/spec/SPEC.md`](docs/spec/SPEC.md)
- Design system: [`DESIGN.md`](DESIGN.md)

The repo contains the Android app (Capacitor, `apps/web`), the Cloudflare
Worker (`apps/worker`), and a one-page brand site (`apps/web/brand`, built to
`apps/web/dist-site`).

```bash
pnpm install
pnpm dev          # web app on :5173 (PORT overrides)
pnpm dev:worker   # Worker on :8787 (WORKER_PORT overrides)
pnpm build:site   # brand site to apps/web/dist-site
pnpm test && pnpm lint && pnpm typecheck
```
