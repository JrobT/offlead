# T01 · Workspace and tooling

| File | Shows | Review notes |
| --- | --- | --- |
| `scaffold--mobile-light.png` | The scaffold page on a Pixel 7 viewport | OK (unstyled by design; tokens arrive in T6) |
| `scaffold--mobile-dark.png` | The same page, with dark color scheme emulated | **Still white**: no dark tokens yet. Expected for T1; T6 must make this genuinely dark. |
| `scaffold--mobile-reduced-motion.png` | Reduced-motion project | OK (nothing animates yet) |
| `scaffold--desktop-light.png` | Desktop viewport | OK |

**Also verified:**
- `pnpm install`, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass: 7 tests
  across core, worker and web, including a Dexie write and read.
- `wrangler dev` answers `GET /health` with `{"ok":true}`, and reflects CORS
  only for allowed origins.
