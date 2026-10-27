# Offlead

Dog-walk loops that fit the time you have, from your front door.

- Product spec: [`docs/spec/SPEC.md`](docs/spec/SPEC.md)
- Design system: [`DESIGN.md`](DESIGN.md)
- Plan and tasks: [`tasks/plan.md`](tasks/plan.md), [`tasks/todo.md`](tasks/todo.md)

```bash
pnpm install
pnpm dev          # web app on :5173 (PORT overrides)
pnpm dev:worker   # Worker on :8787 (WORKER_PORT overrides)
pnpm test && pnpm lint && pnpm typecheck
```
