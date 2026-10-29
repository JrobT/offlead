# WALKDATA: walking-data storage and clock fixes

Walking review (`docs/reviews/2026-10-28-walking-data.md`) items S10, S11, N6 (the rest) and N7,
and SPEC decision 58. Plan §2 items 7 and 8.

## What changed

| Item | Change |
| --- | --- |
| S11, decision 58 | Dexie schema **version 2**: `walks` gains an index on `recording`. IndexedDB can't index a boolean, so a draft's `recording: true` is stored as `1` (a DBCore middleware on writes) and read back as `true` (a `reading` hook); finished walks have no `recording`, so the index holds drafts only. `findDrafts` and `finishedWalks` query by the index and read no row they don't return. The `offlead.walking.draft` localStorage hint (the earlier stop-gap for S11) is gone. |
| S10 | New table **`walkChunks`** (`++seq, walkId`): each save appends only the fixes not yet stored, as one row, and writes the `walks` row only when the pauses changed. `readWalk` puts a draft's track back together (row track + chunks, merged by `t`). Finishing a walk compacts it into one `walks` row with its whole track and drops its chunks, so `db.walks.get` and `finishedWalks` keep returning whole tracks (the GPX export's accessors are unchanged). Journal recovery appends a chunk too. Deleting a walk (history, recovery prompt, the recorder's own cleanup) deletes its chunks; "Delete all data" clears every table, chunks included. |
| Upgrade | The v2 `upgrade()` turns each existing draft's `recording: true` into `1` and moves its track into one chunk. Finished walks are untouched. Reads accept both shapes anyway. |
| N7 | Pause edges are on the **fix clock**. The recorder learns the offset (fix clock minus page clock) from live fixes: the highest reading of the last 10 s wins, because a late fix (a screen-off batch, a journal replay) only ever reads low. A pause set before any fix arrived, and the gap pause on a resume after a kill, are moved onto the fix clock when the first fix arrives (and refined for 10 s). The walking screen's timer and the notification's paused time use the offset. `finishWalk` takes the recorder's offset and summarises with the start and end moved onto the fix clock (so `summariseWalk`'s clipping compares like with like); stored `startedAt`/`endedAt` stay on the page clock. |
| N6 (rest) | Android: a fix journaled while the walk is paused carries `"paused":true`. After a kill, `WalkStats.replay` replays the journal with each fix's paused state, so the notification no longer counts distance walked during pauses before the kill. The new session starts unpaused (the page says otherwise). |

## Bytes written per draft save: 60-minute synthetic walk

`packages/core/src/syntheticWalk.ts` on a 60-minute London fixture loop, 3,999 fixes, fed through
the real `WalkRecorder` into fake-indexeddb. Every row written is measured as its JSON length
(`src/features/walking/saveBytes.evidence.test.ts`; raw numbers in `save-bytes.json`). "Before" is
`main` at 60f0e1f.

| Cadence | Saves | Per save, first | Per save, median | Per save, at 60 min | Total over the walk | Finish |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Web, every 5 s, before | 661 | 969 B | 200,418 B | 400,440 B | 132.5 MB | 801 KB |
| Web, every 5 s, after | 661 | 662 B | 660 B | 658 B | 0.44 MB | 401 KB |
| Android, every 30 s, before | 118 | 3,873 B | 203,717 B | 400,241 B | 23.8 MB | 801 KB |
| Android, every 30 s, after | 118 | 3,566 B | 3,460 B | 3,559 B | 0.41 MB | 401 KB |

A save now costs the same at minute 60 as at minute 1: about 600× less per save at the end of the
walk on the web, 300× less in total; 110× and 58× on Android's cadence. Finishing writes the whole
track once (the compaction) instead of twice. Reproduce with
`MEASURE_SAVES=1 MEASURE_LABEL=after pnpm --filter @offlead/web exec vitest run saveBytes`.

## Files

| File | What it shows | Fixed after reviewing it |
| --- | --- | --- |
| `save-bytes.json` | The measurements above, before and after. | — |
| `recovery-prompt-after-upgrade--mobile-light.png` | Chromium: a draft written by a **version 1** database (raw IndexedDB), opened by the app: the upgrade runs, the prompt offers it, and its distance (190 m) comes from the track moved into a chunk. The test then checks the raw rows (`recording: 1`, empty row track, one 20-fix chunk, IDB version 20) and saves the walk whole. | — |
| `recovery-prompt--mobile-light.png` | A reload mid-walk: the draft (chunks) is found by the index and offered. | — |
| `walking-resumed--mobile-light.png` | Resume: the saved fixes (read back from chunks) are replayed; the line, progress and distance are back. | — |
| `walking-paused--mobile-light.png` | Paused: the timer stands still (fix-clock pauses with the offset). | — |

## Tests

Written first. Run against the old recorder, six of the seven new recorder tests fail (S10 bytes,
three N7 pause tests, two N7 resume-gap tests); the seventh (a late fix) came later. All pass now.

- `lib/db/schema.test.ts`: the `recording` index (stored 1, read `true` by get, toArray, where,
  bulkGet; the caller's object untouched); the v1 → v2 upgrade.
- `lib/db/walks.test.ts`: `finishedWalks` and `draftWalks` read only the rows they return (a
  DBCore meter, `lib/db/dbMeter.ts`); `readWalk` merges both shapes; a save appends one chunk and
  writes the row only for new pauses; a gone draft is written again whole, a finished one is left
  alone; delete takes the chunks; compaction.
- `features/walking/recovery.test.ts`: journal folds append only the new fixes; drafts found by
  the index without reading a finished walk.
- `features/walking/WalkRecorder.test.ts`: every save of a 20-minute walk under 1.5 KB and not
  growing (S10); a pause keeps out exactly the fixes taken while paused, with the page clock 10 min
  ahead and 10 min behind, and the timer stands still (N7); a pause before the first fix moves onto
  the fix clock; the resume gap in the fix clock both ways; a late fix doesn't drag the clock back.
- `features/summary/finishWalk.test.ts`: a draft read from chunks is stored as one row; the
  summary on the fix clock with a 10-minute skew.
- `features/settings/deleteAllData.test.ts`: chunks cleared.
- JVM: `WalkJournalTest.pausedFixesAreMarkedAndReadBack`,
  `WalkStatsTest.replaysAJournalWithItsPausesAfterAKill`,
  `WalkStatsTest.replayEndingInAPauseLeavesTheNextSessionUnpaused` (37 JVM tests pass).
- e2e (`j2-walking`, `j2-off-route`, mobile-light): 25 listed, 24 passed, 1 skipped by design,
  including the new v1 → v2 upgrade test.

## Gate

- `eslint . --max-warnings=0`: passes. `prettier --check .`: passes.
- `pnpm --filter @offlead/core test`: 363 passed. Core typecheck passes.
- `pnpm --filter @offlead/web test`: 948 passed, 12 failed, all in files other builders own, from
  the api.ts contract change at 60f0e1f: `useLoops.test.tsx`, `GoalScreen.test.tsx`,
  `startPointApi.test.ts`, `useWayHome.test.tsx` (4), `installHash.test.ts`, `emitter.test.ts`,
  and `production-build.test.ts` (2) and `bundleBudget.test.ts`, which can't build while
  `useWayHome.ts` imports the removed `RouteHomeResponseSchema`.
- Web typecheck: 10 errors, all foreign (`useLoops.ts`, `useLoops.test.tsx`, `startPointApi.ts`,
  `useWayHome.ts`, `telemetry/index.ts`, `emitter.test.ts`). None in this change's files.
- The walking screen doesn't load at 60f0e1f for the same reason (`useWayHome.ts`). The e2e run
  used a temporary, uncommitted shim of that one import; the file is unchanged in the commit.

## Limits

- `startedAt` and `endedAt` stay on the page clock. "Save walk" from the recovery prompt (no
  recorder, so no offset) still ends the walk at its last fix's time against a page-clock start
  (N5); on a phone with automatic time off that duration is off by the skew.
- A pause pressed before any fix has arrived uses the page clock until the first fix moves it.
- The bundle budget couldn't be measured (the build fails on the foreign import). Dexie stays where
  it was: the new imports of `lib/db/walks` are in modules that already import the database, or
  dynamic.
