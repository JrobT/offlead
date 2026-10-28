# Agent slots and locks

The Orchestrator keeps this file up to date. Each builder takes a free slot
and frees it when its branch is merged.

| Slot | Vite | Worker           | Worktree                      | Task / branch                                       | Agent             | Status |
| ---- | ---- | ---------------- | ----------------------------- | --------------------------------------------------- | ----------------- | ------ |
| 0    | 5173 | 8787             | `offlead/` (main)             | Orchestrator                                        | Opus 5.5 · high   | active |
| 1    | 5174 | 8788             | `../offlead-wt/fix-loops-ui`  | `fix/loops-ui`: C1–C4                               | Sonnet 5.5 · high | active |
| 2    | 5175 | 8789             | `../offlead-wt/fix-goal`      | `fix/goal`: C5, C9, C10, settings republish, Button | Sonnet 5.5 · med  | active |
| 3    | 5176 | 8790             | `../offlead-wt/T12`           | `task/T12-walking`                                  | Sonnet 5.5 · high | active |
| 4    | 5177 | 8791             | `../offlead-wt/T13`           | `task/T13-off-route`                                | Sonnet 5.5 · med  | active |
| 5    | 5178 | 8792             | `../offlead-wt/T15`           | `task/T15-summary`                                  | Sonnet 5.5 · med  | active |
| 6    | 5179 | 8793, GH 8995/97 | `../offlead-wt/fix-loops-api` | `fix/loops-api`: C6, C7, installHash, Worker CPU    | Opus 5.5 · high   | active |
| 7    | 5180 | 8794             | `../offlead-wt/T14`           | `task/T14-android-walking`                          | Opus 5.5 · xhigh  | active |

## Device locks

| Device                           | Held by                         | Since      |
| -------------------------------- | ------------------------------- | ---------- |
| Emulator `Medium_Phone_API_37.0` | slot 1 (one check at 130% text) | 2026-10-28 |
| Emulator `A15_like_API35`        | slot 7 (T14)                    | 2026-10-28 |
| Samsung A15 (USB)                | Orchestrator only               | 2026-10-28 |
| Gradle build slots (max 2)       | —                               | —          |
