# Agent slots and locks

The Orchestrator keeps this file up to date. Each builder takes a free slot
and frees it when its branch is merged.

| Slot | Vite | Worker           | Worktree               | Task / branch                  | Agent             | Status |
| ---- | ---- | ---------------- | ---------------------- | ------------------------------ | ----------------- | ------ |
| 0    | 5173 | 8787             | `offlead/` (main)      | Orchestrator                   | Opus 5.5 · high   | active |
| 1    | 5174 | 8788             | `../offlead-wt/T19`    | `task/T19-walks`               | Sonnet 5.5 · med  | active |
| 2    | 5175 | 8789             | `../offlead-wt/T20`    | `task/T20-stats`               | Sonnet 5.5 · med  | active |
| 3    | 5176 | 8790             | `../offlead-wt/T21`    | `task/T21-settings`            | Sonnet 5.5 · med  | active |
| 4    | 5177 | 8791             | `../offlead-wt/T16`    | `task/T16-reports`             | Sonnet 5.5 · med  | active |
| 5    | 5178 | 8792             | `../offlead-wt/T23`    | `task/T23-pins` (+ C8 detours) | Sonnet 5.5 · high | active |
| 6    | 5179 | 8793, GH 8995/97 | `../offlead-wt/T33-r2` | `task/T33-r2-guards`           | Opus 5.5 · high   | active |
| 7    | 5180 | 8794             | —                      | —                              | —                 | free   |

## Device locks

| Device                           | Held by           | Since      |
| -------------------------------- | ----------------- | ---------- |
| Emulator `Medium_Phone_API_37.0` | —                 | 2026-10-28 |
| Emulator `A15_like_API35`        | —                 | 2026-10-28 |
| Samsung A15 (USB)                | Orchestrator only | 2026-10-28 |
| Gradle build slots (max 2)       | —                 | —          |
