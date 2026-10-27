# Agent slots and locks

The Orchestrator keeps this file up to date. Each builder takes a free slot
and frees it when its branch is merged.

| Slot | Vite | Worker    | Worktree          | Task / branch                                                 | Agent             | Status |
| ---- | ---- | --------- | ----------------- | ------------------------------------------------------------- | ----------------- | ------ |
| 0    | 5173 | 8787      | `offlead/` (main) | Orchestrator                                                  | Opus 5.5 · high   | active |
| 1    | 5174 | 8788      | worktree          | T7 app shell + Dexie                                          | Sonnet 5.5 · high | active |
| 2    | 5175 | 8789      | worktree          | T8 map component                                              | Sonnet 5.5 · high | active |
| 3    | 5176 | 8990–8999 | worktree          | GraphHopper spike fixes + tuning                              | Opus 5.5 · xhigh  | active |
| 4    | 5177 | 8791      | worktree          | T17 share renderer                                            | Sonnet 5.5 · high | active |
| 5    | 5178 | 8792      | worktree          | Core batch (progress, off-route, summary, stats, pace, units) | Opus 5.5 · high   | active |
| 6    | 5179 | 8793      | worktree          | Worker batch                                                  | Sonnet 5.5 · high | active |

## Device locks

| Device                           | Held by                   | Since      |
| -------------------------------- | ------------------------- | ---------- |
| Emulator `Medium_Phone_API_37.0` | T8 (map perf on emulator) | 2026-10-27 |
| Emulator `A15_like_API35`        | T7 (back button, shell)   | 2026-10-27 |
| Samsung A15 (USB)                | —                         | —          |
| Gradle build slots (max 2)       | —                         | —          |
