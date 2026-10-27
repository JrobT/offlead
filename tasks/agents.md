# Agent slots and locks

The Orchestrator keeps this file up to date. Each builder takes a free slot
and frees it when its branch is merged.

| Slot | Vite | Worker    | Worktree          | Task / branch                                  | Agent               | Status |
| ---- | ---- | --------- | ----------------- | ---------------------------------------------- | ------------------- | ------ |
| 0    | 5173 | 8787      | `offlead/` (main) | Orchestrator                                   | Opus 5.5 · high     | active |
| 1    | 5174 | 8788      | worktree          | T9 goal screen + start point                   | Sonnet 5.5 · medium | active |
| 2    | 5175 | 8789      | worktree          | T10 loop fetching + scoring                    | Opus 5.5 · high     | active |
| 3    | 5176 | 8990–8999 | worktree          | CI: stable map e2e (port 5176)                 | Sonnet 5.5 · high   | active |
| 4    | 5177 | 8791      | worktree          | —                                              | —                   | free   |
| 5    | 5178 | 8792      | worktree          | T11 loop cards + map sync                      | Sonnet 5.5 · high   | active |
| 6    | 5179 | 8793      | worktree          | Device rig for Checkpoint C (GraphHopper 8995) | Sonnet 5.5 · medium | active |

## Device locks

| Device                           | Held by | Since      |
| -------------------------------- | ------- | ---------- |
| Emulator `Medium_Phone_API_37.0` | —       | 2026-10-27 |
| Emulator `A15_like_API35`        | —       | 2026-10-27 |
| Samsung A15 (USB)                | —       | —          |
| Gradle build slots (max 2)       | —       | —          |
