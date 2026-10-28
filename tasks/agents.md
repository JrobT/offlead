# Agent slots and locks

The Orchestrator keeps this file up to date. Each builder takes a free slot
and frees it when its branch is merged.

| Slot | Vite | Worker           | Worktree          | Task / branch | Agent           | Status |
| ---- | ---- | ---------------- | ----------------- | ------------- | --------------- | ------ |
| 0    | 5173 | 8787             | `offlead/` (main) | Orchestrator  | Opus 5.5 · high | active |
| 1    | 5174 | 8788             | —                 | —             | —               | free   |
| 2    | 5175 | 8789             | —                 | —             | —               | free   |
| 3    | 5176 | 8790             | —                 | —             | —               | free   |
| 4    | 5177 | 8791             | —                 | —             | —               | free   |
| 5    | 5178 | 8792             | —                 | —             | —               | free   |
| 6    | 5179 | 8793, GH 8995/97 | —                 | —             | —               | free   |
| 7    | 5180 | 8794             | —                 | —             | —               | free   |

## Device locks

| Device                           | Held by           | Since      |
| -------------------------------- | ----------------- | ---------- |
| Emulator `Medium_Phone_API_37.0` | —                 | 2026-10-28 |
| Emulator `A15_like_API35`        | —                 | 2026-10-28 |
| Samsung A15 (USB)                | Orchestrator only | 2026-10-28 |
| Gradle build slots (max 2)       | —                 | —          |
