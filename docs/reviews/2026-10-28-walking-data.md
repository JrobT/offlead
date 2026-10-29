# Review: walking, recording and walk data (2026-10-28)

A code review of the riskiest paths on `main` after today's merges. Those merges had unit tests but
no code review. This review is read-only: it changes no code.

- **Reviewed at:** `main` @ `add0123`. `main` moved from `8921375` while the review was running. The
  four new commits touch `OffLeadQuestion.tsx` and `ActiveWalk.tsx` but change only the UI and
  accessibility, and none of the findings below. The line numbers are for `add0123`.
- **Base:** the brief's `a3f7605` is not in this repository (`git log a3f7605..main` gives "bad
  revision"). Today's changes were found with `git log --since=2026-10-28 -- apps/web`: 83 commits,
  starting at `a0b2b40` ("Contracts for the fix wave and Checkpoint D").
- **Scope:** `features/walking/**`, `lib/platform/geo*.ts`, `network.ts`, `walkRecorder.ts`,
  `offleadNative.ts`, the Android `app/offlead/*.java`, `features/summary/**`,
  `features/settings/deleteAllData.ts`, `lib/db/**` and `lib/telemetry/**`.
- **Tests run:** 27 Vitest files in scope, 222 tests, all pass. `./gradlew testDebugUnitTest`: 28
  JVM tests (WalkJournal, WalkStats, ClearWebData, NetworkStatus), all pass. No device was used.

**Verdict: request changes.** There is 1 must-fix, 13 should-fix and 10 nits.

| Severity   | Count | Theme                                                                                              |
| ---------- | ----: | -------------------------------------------------------------------------------------------------- |
| Must-fix   |     1 | Resuming after a swipe-away silently drops the part of the walk recorded while the prompt was open |
| Should-fix |    13 | Race conditions on start, finish and recovery; gaps in delete-all; native Sentry; battery and work |
| Nit        |    10 | Telemetry accuracy, clocks, notification figures, small gaps in cleanup                            |

## Fix status

Fixed on branch `fix/walking-review` (2026-10-28). Each commit passed the local gate (lint,
format, typecheck, unit tests); the JVM tests (33) pass, and `j2-walking` plus `j4-settings` pass
on mobile-light (13 tests). No Dexie schema change and no new dependency.

| Finding | Status                                   | Commit               | Notes                                                                                                                                                                                                                                                                                                                                                     |
| ------- | ---------------------------------------- | -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M1      | Fixed                                    | `cfc6a62`            | `resume()` re-reads the draft from Dexie, folds the journal with the stored pauses, and adds a gap pause only when `geo.recordingStatus()` says the walk is not still recording (after the journal's last fix). The test in the review is in `WalkRecorder.test.ts`.                                                                                      |
| S1      | Fixed                                    | `e7a5615`            | `'off'` pauses like `'denied'`; resuming checks `geo.locationEnabled()` as well as the permission.                                                                                                                                                                                                                                                        |
| S2      | Fixed                                    | `e7a5615`            | `disposed` checked after each await in `start`, `resume` and `begin`; the empty draft is removed; `walk_started` counted after `begin()`.                                                                                                                                                                                                                 |
| S3      | Fixed                                    | `e7a5615`            | A `finished` flag that is never reset; `end()` after a finish returns the id; `save()`/`dispose()` refuse to write.                                                                                                                                                                                                                                       |
| S4      | Fixed                                    | `fab1ef8`            | Journal read first, then get, merge and put in one `rw` transaction.                                                                                                                                                                                                                                                                                      |
| S5      | Fixed                                    | `fab1ef8`            | Orphans with more than 5 fixes are rebuilt into a draft unless the walk has a tombstone (`offlead.walking.deleted`, from Discard, history Delete and the recorder's own cleanup). Start calls `requestPersistence` (it already ran at boot, except on Firefox).                                                                                           |
| S6      | Fixed                                    | `e7a5615`            | `finishWalk` awaits the stop; a failed stop drops the walk from `attached`, so `journal.clear` checks `status()` and stops it first.                                                                                                                                                                                                                      |
| S7      | Fixed                                    | `f866c09`            | The usage-counts choice is kept across the reset (mirror and Dexie).                                                                                                                                                                                                                                                                                      |
| S8      | Fixed                                    | `f866c09`            | Hard reload after the delete, to `/settings` rather than `/`, so the screen can still say it's done.                                                                                                                                                                                                                                                      |
| S9      | Fixed; superseded by 67 (Sentry removed) | `621fe77`            | `enableNative: false` on Android. `enableNativeCrashHandling: false` doesn't work in `@sentry/capacitor` 4.4 (its `FilterNativeOptions` drops it). Decision recorded under PRIV-01. Native crashes go unreported until there is a native scrubber.                                                                                                        |
| S10     | Fixed                                    | `ef1a332`, `98d0224` | Dexie every 30 s on Android, 5 s on the web. Then (schema v2) a `walkChunks` table: a save appends only the new fixes; finishing compacts the walk into one row. 60-minute walk, web: 400 KB → 658 B per save at the end, 132.5 MB → 0.44 MB in all (`docs/evidence/WALKDATA`).                                                                           |
| S11     | Fixed                                    | `fab1ef8`, `98d0224` | Schema v2 (decision 58): `walks.recording` indexed (a draft stored as 1, read as `true`; IndexedDB can't index a boolean). `findDrafts` and `finishedWalks` read only the rows they return. The draft hint is gone.                                                                                                                                       |
| S12     | Fixed                                    | `ef1a332`            | `journalRead({ walkId, afterT })`; replay and the screen-on reconcile pass it; a screen-on read within 1 s of a replay is skipped.                                                                                                                                                                                                                        |
| S13     | Fixed, not measured                      | `ef1a332`            | Screen off: fixes sent in batches at most every 10 s (`FixBatcher`); page hidden: published at most every 5 s. **Not done:** `batterystats` on a low-end phone (no device).                                                                                                                                                                               |
| N1      | Fixed                                    | `ac67332`            | `paused` flag via `updateNotification`: balanced power, 10 s updates while paused. Not measured on a device.                                                                                                                                                                                                                                              |
| N2      | Fixed                                    | `e7a5615`, `fab1ef8` | `walk_started` after `begin()`; `walk_completed` after the commit, only by the call that finished.                                                                                                                                                                                                                                                        |
| N3      | Fixed                                    | `e7a5615`            | The detector is timed by `fix.t`.                                                                                                                                                                                                                                                                                                                         |
| N4      | Fixed                                    | `a0d58de`            | Bare finite non-integer numbers with 4+ decimals in [-180, 180] become `[position]`; timestamps are far above 180.                                                                                                                                                                                                                                        |
| N5      | Fixed                                    | `a0d58de`            | The summary finishes a recording walk at `max(lastFix.t, startedAt)`.                                                                                                                                                                                                                                                                                     |
| N6      | Fixed                                    | `ac67332`, `98d0224` | `startedAt` in `StartOptions`; `WalkStats` adds no distance while paused. Fixes journaled while paused carry `"paused":true`, and `WalkStats.replay` honours it after a kill (JVM tests).                                                                                                                                                                 |
| N7      | Fixed                                    | `98d0224`            | Pause edges on the fix clock, the offset learned from live fixes (the highest reading of 10 s; late fixes read low); edges set before the first fix, and the resume gap, move onto it. `finishWalk` summarises on the fix clock. Tested with a page clock 10 min ahead and behind; not checked on a device. `startedAt`/`endedAt` stay on the page clock. |
| N8      | Fixed                                    | `f866c09`            | `clearWebData` empties `cache/share`; the S8 reload drops this page's `history.state` (earlier history entries keep theirs).                                                                                                                                                                                                                              |
| N9      | Fixed                                    | `ef1a332`            |                                                                                                                                                                                                                                                                                                                                                           |
| N10     | Fixed                                    | `a0d58de`            | Optional `startPoint` on the draft (not indexed, so no Dexie schema change); dropped on finish.                                                                                                                                                                                                                                                           |

No coordinates leak to logs, URLs, notifications or telemetry in the code reviewed. Sentry events from
the page are scrubbed, but native Android events are not (S9).

---

## Must-fix

### M1. Resume after a swipe-away drops the fixes the service kept recording, and adds a pause that never happened

**Where**

- `apps/web/src/features/walking/WalkRecorder.ts:187-207`, especially line 199:
  `else if (now - lastT > RESUME_GAP_MS) this.pauses.push({ from: lastT + 1, to: now })`
- `apps/web/src/features/walking/WalkingScreen.tsx:40`: `resume(entry.draft, …)` passes the snapshot
  taken when the prompt opened.
- `apps/web/src/features/walking/useWalkingEntry.ts:92-95`
- `apps/web/src/features/walking/draft.ts:36-38`: `inPause`. `mergeFixes` drops every journal fix
  inside a pause.

**What's wrong.** The design keeps the service recording when the app is swiped away
(`WalkRecorderService.onTaskRemoved`). The notification still says the walk is recording. On
relaunch, `useWalkingEntry` folds the journal into Dexie and shows "Resume or save your walk?" with
that draft. While the prompt is open, the service goes on appending fixes to the journal.

When the walker taps Resume, `resume()` uses the stale snapshot. It never reads the journal again,
and it never asks whether the native session is still running. If more than 10 s have passed since
the snapshot's last fix, it records a pause from `lastT + 1` to `now`. Every journal fix in that
window is then inside a pause, so each later `mergeFixes` drops it: the reconcile when the page
becomes visible, the fold in `finishWalk` and `recoverJournals`. The summary also takes that time
off the walk.

**Failure scenario**

1. The walker swipes the app away mid-walk and keeps walking. The service records.
2. They tap the notification to check progress. The prompt opens, and they pocket the phone because
   the notification still says recording.
3. Twenty minutes later they tap Resume.
4. Those 20 minutes are gone: no track, no distance, no time. The summary shows a 20-minute pause the
   walker never took.

The same happens, at a smaller scale, every time the prompt stays open for more than 10 s.

No test covers this path. `recovery.test.ts` tests the fold, and `WalkRecorder.test.ts` tests
resume with a fake clock, but no test resumes while the service is still recording.

**Fix**

1. In `resume()`, before working out the gap, read the journal (`deps.geo.journal.read(draft.id)`)
   and merge it into `this.track` with the draft's _stored_ pauses.
2. Add `status()` to `RecorderGeo` (Android: `WalkRecorder.status()`; web: `{recording: false}`).
   If the native session is still recording this `walkId`, do not add a gap pause: the walk never
   stopped. Add the gap pause only when the recording really stopped (a kill, or Back).
3. On Resume, re-read the draft from Dexie rather than using the prompt's snapshot.
4. Add a test: a draft with its last fix at T, a journal with fixes from T+1 s to T+60 s, `now` at
   T+60 s, and the native status recording. Expect all 60 fixes in the track and no new pause.

---

## Should-fix

### S1. Switching Location off mid-walk on Android is ignored, so the "Location was switched off" pause never happens

**Where:** `apps/web/src/lib/platform/geo.android.ts:201-205` emits `GeoError('off')`.
`apps/web/src/features/walking/WalkRecorder.ts:319-325` reacts only to `code === 'denied'`.

**What's wrong.** `walkingStrings.locationLost` says "Location was switched off. We paused your walk."
On Android, switching Location off produces `'off'`, which the recorder ignores. Revoking the
permission mid-walk usually kills the process, so `'denied'` almost never arrives. The test at
`WalkRecorder.test.ts:313` is called "location is switched off" but sends `'denied'`.

**Failure scenario.** The walker turns Location off by mistake. No banner appears, and the walk is
not paused. After 15 s "GPS is weak" shows. When Location comes back, the filter draws a straight
line across the gap, because it has no `breakSegment` there, and counts it as distance.

**Fix.** Handle `'off'` the same way as `'denied'`: set `locationLost` and `pause()`. In
`resumeFromPause`, check that Location is on (`OffleadNative.locationEnabled()`), not only the
permission. Change the test to send `'off'`.

### S2. Leaving during the location prompt leaves an empty draft and counts `walk_started`

**Where:** `apps/web/src/features/walking/WalkRecorder.ts:167-184` (`start`), `263-272`
(`dispose`), `413` (`if (this.closed)` in `begin`).

**What's wrong.** `start()` never checks `this.disposed` after its awaits. If the screen unmounts
while `locationAllowed()` is waiting on the permission prompt, `dispose()` runs. There is no draft
yet, so the save returns at once and sets `closed = true`. When the walker then answers "Allow",
`start()` writes a new draft and calls `trackWalkStarted()`. `begin()` starts the watcher, and only
then sees `closed` and stops it.

**Failure scenario.** The walker taps Start, then Back while the browser or Android permission
dialog is up, then "Allow". On the next launch they get "Resume or save your walk?" for a walk with
0 fixes that they never started. On Android the foreground service also starts and stops, so its
notification flashes up.

**Fix.** After each `await` in `start()`, `resume()` and `begin()`, return if `this.disposed`, and
test `disposed` rather than `closed` in `begin`. Call `trackWalkStarted()` only after `begin()`
succeeds.

### S3. A second `end()` after a finish can turn the finished walk back into a draft, so parks are counted twice

**Where:** `apps/web/src/features/walking/WalkRecorder.ts:256-261`, `523-554` (line 544:
`this.closed = false`), `263-272`.

**What's wrong.** `end()` dedupes only while a finish is in flight; `ending` is cleared in
`finally`. If `end()` is called again once the status is `'ended'`, `finishWalk()` runs again:

1. `save()` returns early because `closed` is true, so `dirty` stays true.
2. It throws "The draft could not be saved".
3. The catch sets `closed = false` and the status stays at `'ending'`.
4. The next `dispose()`, when the screen unmounts, passes its `status === 'ended'` guard and saves
   `{...draft, track, pauses}`. That draft still has `recording: true`.

The finished walk in Dexie is overwritten with a draft. It disappears from the history, and the next
launch offers "Resume or save". Saving it runs `finishWalk` again, which adds another visit to each
park in `parksSeen`.

**Failure scenario.** The UI cannot reach this today, because buttons are disabled outside
`recording` and `paused`. But nothing in the recorder enforces it, and one future caller of `end()`
(a notification action, a second auto-end source) turns it into silent corruption and double
counting.

**Fix.**

- `end()`: if `status === 'ended'`, return `Promise.resolve(draft.id)`.
- Keep a `finished` flag that is set once `deps.finish` resolves and never reset. `save()` and
  `dispose()` must refuse to write once it is set.
- In the catch, reset `closed` only if the finish did not commit.
- Add a test: call `end()` twice, then `dispose()`, and check that the walk in Dexie is still
  finished.

### S4. `recoverJournals` reads, changes and writes the walk outside a transaction, racing the recorder's last save

**Where:** `apps/web/src/features/walking/recovery.ts:38-43`, called from
`apps/web/src/features/walking/RecoveryGate.tsx:28-33` when the walker leaves the walking screen.

**What's wrong.** When the walker leaves the walking screen, `RecoveryGate` runs `draftWaiting()`
while `dispose()`'s last save is still in flight. `recoverJournals` does `get` and then
`put({...walk, track})` with no transaction around them. If its `get` runs before the recorder's
put and its own `put` runs after, it writes back the old `pauses`.

**Failure scenario.** The walker taps Pause and then Back within a second. The pause is lost, and the
fixes taken while paused stay in the journal. They now count as walked distance.

**Fix.** Read the journal first, because a native call can't sit inside a Dexie transaction. Then
do the `get`, the merge and the `put` inside `db.transaction('rw', db.walks, …)`, and merge
`pauses` from the fresh `get`.

### S5. A journal whose Dexie record has gone is deleted as an orphan, even when it is the only copy of the walk

**Where:** `apps/web/src/features/walking/recovery.ts:51`. No `navigator.storage.persist()` call
exists anywhere in `apps/web/src`.

**What's wrong.** The orphan rule ("no Dexie walk means it was deleted") assumes that IndexedDB never
loses data. WebView and browser storage is best-effort: it can be evicted under storage pressure
unless persistence is granted. Chrome also commits IndexedDB with relaxed durability, so a draft
written moments before a power cut can be missing while the fsynced journal survives.

**Failure scenario.** On a nearly full low-end phone, the origin's storage is evicted mid-walk. On
relaunch, the journal, which holds the whole walk, is deleted without a prompt.

**Fix**

- Call `navigator.storage.persist()` once, at first launch or first walk.
- When a journal has no walk, don't delete it if it holds more than a few fixes. Rebuild a draft from
  it (`newDraft(firstFix.t, null)` plus `mergeFixes`) and let the prompt decide. Delete the journal
  only when the walk was deleted on purpose; a small tombstone in `localStorage` from the discard and
  delete paths is enough to tell.

### S6. `finishWalk` doesn't wait for the native stop; if the stop fails, a finished walk goes on recording

**Where:** `apps/web/src/features/walking/WalkRecorder.ts:453-457` (`teardown` does
`void this.stopWatcher()`), `550`. Also `apps/web/src/lib/platform/geo.android.ts:125-131`.

**What's wrong.** `stopWatcher` swallows errors. `WalkRecorder.stop()` can reject, for example when
the 10 s `FutureTask` timeout in `WalkRecorderService.onRecorderThread` expires. If it rejects, the
walk id stays in `attached`, so `journal.clear` (line 550) deletes the file but leaves the recording
running.

**Failure scenario.** The service is slow to stop on a loaded phone. The walk is saved and the
summary shows, but the "Recording your walk" notification and high-accuracy GPS stay on until the
next cold launch. The service also writes a fresh journal for a walk that is already finished.

**Fix.** In `finishWalk`, `await this.stopWatcher()`. If it fails, call `WalkRecorder.status()` and
`stop()` explicitly before clearing the journal, as `journal.clear` already does when no page is
attached.

### S7. "Delete all data" switches anonymous usage counts back on

**Where:** `apps/web/src/features/settings/deleteAllData.ts:73`.

**What's wrong.** `setUsageCounts(true)` removes the walker's opt-out, under PECR (privacy audit
PRIV-06). Someone who switched the counters off and then deletes their data, which is a privacy
action, is opted back in without being asked. Their next `app_open` event is sent.

**Fix.** Keep the current choice across the reset. Read `usageCountsEnabled()` before clearing, and
write it into the first-run settings that `reloadSettings` creates. If the product decision really is
"back to defaults", the confirmation dialog must say so.

### S8. "Delete all data" leaves the in-memory state, and the app is not reloaded

**Where:** `apps/web/src/features/settings/deleteAllData.ts:53-80`,
`apps/web/src/features/settings/SettingsScreen.tsx:129-139`, `apps/web/src/features/loops/polyline.ts:4`.

**What's wrong.** Storage is cleared, but the running page keeps:

- the decoded loop lines in `polyline.ts`'s module-level `cache`;
- whatever the mounted screens and MapLibre hold in memory, such as the tiles of the home area;
- `installHash`'s memo.

The settings screen just shows "done".

**Failure scenario.** The walker deletes all data and goes back to Walk. They still see the loops
round their home until the app is restarted, and a shared phone shows the same.

**Fix.** After `deleteAllData()` succeeds, do a hard reload to the start
(`window.location.replace('/')`). This drops all in-memory state and the router's `history.state`
(see N8).

### S9. Native Android Sentry events skip `scrubEvent`

**Superseded by decision 67 (2026-10-29):** Sentry is removed from the web and Android apps, so there is nothing left to scrub. Kept as history.

**Where:** `apps/web/src/lib/telemetry/sentry.ts:25-43, 63`. In `@sentry/capacitor` 4.4,
`dist/esm/nativeOptions.js` excludes `beforeSend` and `beforeBreadcrumb` from the native options, and
`SentryCapacitor.java:139` sets a native `beforeSend` that only tags the event.

**What's wrong.** Java crashes, ANRs and NDK events from the native SDK go out without the JS
scrubber. Breadcrumbs synced from JS are already filtered. Native auto-breadcrumbs (lifecycle,
system events) and ANR thread dumps are not filtered. I found no source of coordinates in the
current Java code, so this is defence in depth, not a known leak. Still, the privacy policy's
"Sentry scrubs coordinates" holds only for the page.

**Fix.** Choose one:

- set `enableNativeCrashHandling: false` until there is a native scrubber; or
- add a native `SentryOptions.BeforeSendCallback` and `BeforeBreadcrumbCallback` in `MainActivity`
  that drops `extra`, `contexts.app` and other app data, and drops breadcrumbs that are not
  lifecycle ones.

Either way, record the decision in the privacy audit.

### S10. Performance: the whole track is rewritten to IndexedDB every 5 s

**Where:** `apps/web/src/features/walking/WalkRecorder.ts:462-490` (`put({...draft, track, pauses})`)
and `SAVE_EVERY_MS = 5_000`.

**What's wrong.** Each save structured-clones the whole track and commits it. A 90-minute walk at
1 Hz has about 5,400 fixes, about 400 KB per save and more than 1,000 saves, so the work grows with
the square of the walk's length. On a low-end phone that is real CPU and flash wear. Each save also
competes with the map for the main thread.

**Fix.** On Android, the native journal is the durable copy. Save to Dexie much less often there
(for example every 30 s, and when the page is hidden), and keep 5 s on the web. In the longer term,
store fixes in an append-only chunk table. That is a schema change, so it needs founder approval.

### S11. Performance: `findDrafts` loads every walk with its full track on each launch

**Where:** `apps/web/src/features/walking/recovery.ts:62-68` (`orderBy('startedAt').reverse().filter(...)`).
It is called from `draftWaiting.ts:12` on every launch and on every exit from the walking screen,
and from `useWalkingEntry.ts:93`.

**What's wrong.** `recording` has no index, so Dexie deserialises every walk's whole track to test
the flag. A walk history of 200 walks × 3,000 fixes is about 600,000 objects at each cold start.
`finishedWalks` (`lib/db/walks.ts:9`) does the same for the history tab.

**Fix.** The cheapest fix needs no schema change. Keep the current draft id in `localStorage`
(`offlead.walking.draft`): set it in `start()` and clear it in `finishWalk` and on discard. Check
that id first, and scan the whole table only when the hint is missing. The cleaner fix is a
`version(2)` index on `recording`, which needs founder approval because the schema is owned there.

### S12. Performance: the whole journal crosses the bridge on every screen-on, often twice

**Where:** `apps/web/src/lib/platform/geo.android.ts:175-188` (`replay`) and
`apps/web/src/features/walking/WalkRecorder.ts:502-521` (`reconcileJournal`, which runs on every
`visibilitychange`).

**What's wrong.** Both read the full journal file (`journalRead`) and pass it through JSON across
the Capacitor bridge. Unlocking the phone after a long frozen stretch triggers both: a replay
because fix numbers jumped, and a reconcile because the page became visible. Each one reads every
fix of the walk so far, and Java builds a `JSONArray` of all of them.

**Fix.** Add `journalRead({ walkId, afterT })`, which skips lines with `t <= afterT`, and pass the
last fix time the page knows. Skip the visibility reconcile if a replay started in the last second.

### S13. Battery: every fix runs `evaluateJavascript` and a React render, even with the screen off

**Where:** `apps/web/android/app/src/main/java/app/offlead/WalkRecorderPlugin.java:240-246`,
`apps/web/src/features/walking/WalkRecorder.ts:305-317` (`publish()` on every fix), and
`ActiveWalk.tsx` through `useSyncExternalStore`.

**What's wrong.** At 1 Hz, and up to 6 Hz with `setMinUpdateIntervalMillis(FIX_INTERVAL_MS / 6)`,
each fix wakes the WebView's renderer, runs the filter, progress and off-route code, and re-renders
`ActiveWalk`, for the whole walk with the screen off. The journal already holds every fix, so this
only feeds the off-route nudge while the phone is in a pocket.

**Fix**

- In the plugin, while `!isInteractive()`, either send fixes at most every 10 s or send a "have
  fixes" ping and let the page pull.
- In the recorder, when `document.hidden`, keep ingesting fixes but publish at most every few
  seconds.
- Measure the change with `adb shell dumpsys batterystats` on a low-end device.

---

## Nits

### N1. GPS stays at high accuracy, 1 Hz, while the walk is paused

**Where:** `WalkRecorder.ts:228-237`. `pause()` doesn't tell the service.

**What's wrong.** A 30-minute café stop keeps GPS at full power, and the fixes it records are thrown
away later (`mergeFixes` drops fixes inside a pause).

**Fix.** Add `WalkRecorder.setPaused(true)`. Have it switch to `PRIORITY_BALANCED_POWER_ACCURACY` at
about 10 s, or stop updates while keeping the foreground service.

### N2. Telemetry counts can be off

**Where:** `finishWalk.ts:75` calls `trackWalkCompleted` inside the Dexie transaction.

**What's wrong.** If the transaction aborts afterwards, the completion is still counted, and a retry
counts it again. Separately, `WalkRecorder.ts:182` counts `walk_started` before `begin()` can fail
and delete the draft.

**Fix.** Track the completion after the transaction resolves, and only when this call did the
finish. Count `walk_started` after the watcher has started.

### N3. Old journal fixes go to the off-route detector stamped with the current time

**Where:** `WalkRecorder.ts:517` (`ingest(fix, true)` for reconciled fixes) and `geo.android.ts`'s
replay into `onFix`, which reaches `detector.update(fix, this.deps.now())` at line 336.

**What's wrong.** Minutes of old fixes are judged at one instant. The time spent off route is lost,
and the nudge can fire on an old position.

**Fix.** Pass `fix.t` to the detector for fixes being replayed, or feed them with `live: false`.

### N4. The scrubber only looks inside strings

**Where:** `scrub.ts:94-108`.

**What's wrong.** A bare number under a key that isn't on the sensitive list passes through. For
example, `{ x: 51.4617 }` in `extra` survives, while the string `"51.4617"` would be redacted by
`LONG_DECIMAL`.

**Fix.** Redact finite non-integer numbers with 4 or more decimals in [-180, 180]. Leave
`timestamp` and `start_timestamp` alone.

### N5. The summary closes a recording walk at "now"

**Where:** `useWalkSummary.ts:57`.

**What's wrong.** A walk still marked `recording` is finished with `Date.now()`, so its duration
includes all the time the app was closed. `RecoveryPrompt.tsx:57` uses the last fix's time.

**Fix.** Use the same rule here: `max(lastFix.t, startedAt)`.

### N6. The notification's figures differ from the screen

**Where:** `WalkRecorderService.java:367, 374`.

**What's wrong.** The service starts its clock when the service starts. After a kill it starts from
the first fix in the journal, not from `draft.startedAt`, and `WalkStats` counts distance moved
while paused.

**Fix.** Pass `startedAt` in `StartOptions`. Pass the pauses, or a paused flag, so that `WalkStats`
skips the paused distance.

### N7. Pauses use the page's clock; fixes use the fix's own clock

**Where:** `WalkRecorder.ts:230, 199`, compared with `Location.getTime()` and `position.timestamp`.

**What's wrong.** On a phone with a skewed clock (automatic time switched off), pause windows and the
10 s gap rule are shifted against the fix times.

**Fix.** Worth checking on a device. A fix is to pin pause edges to the nearest fix time.

### N8. "Delete all data" leaves two traces

**What's wrong.**

- The last shared card stays in `cache/share` (`ShareFilesPlugin.java:117`). The card shows the
  route's shape with 200 m trimmed.
- The walking route's `history.state` keeps the loop and its start point.

**Fix.** Empty `cache/share` in `clearWebData`. The reload in S8 clears `history.state`.

### N9. `OffleadNativePlugin.handleOnDestroy` doesn't call `super.handleOnDestroy()`

**Where:** `OffleadNativePlugin.java:404-413`. It also returns early when `networkCallback` is null.

**Fix.** Call `super.handleOnDestroy()` in every path.

### N10. A resumed walk uses `loop.start` as its start point

**Where:** `useRecorder.ts:26`.

**What's wrong.** A resumed walk uses `loop.start`, not the start point the walk began with. The
draft doesn't store that point. "Find a way home" and `LoopProgress` can aim at a different point
after a resume.

**Fix.** Store `start` in the draft. This is a new optional field on `Walk`.

---

## What's done well

- **The journal comes first.** Each fix is appended on the service's own thread before the page sees
  it. A torn last line is handled, the new file and its directory are fsynced, and appends reopen a
  file the page deleted. The `WalkJournal` tests cover these cases.
- **The finish is idempotent.** `finishWalk` checks `recording` inside one `rw` transaction over
  `walks` and `parksSeen`, so concurrent or repeated calls never count a park twice. The only gap is
  S3, which overwrites the walk from outside the transaction.
- **Coordinates are kept out of logs.** Capacitor `loggingBehavior: 'none'`, `debugLog` only in
  debug builds and with no coordinates, no coordinates in URLs or `data-*` attributes, and a
  notification that shows only time and distance.
- **The page's Sentry setup is careful.** It covers key and pattern scrubbing, removes tile URLs,
  `/geocode` and console breadcrumbs, turns off replay and screenshots, and sets
  `sendDefaultPii: false`.
- **Native input is checked.** `SAFE_NAME` validates every walk id and file name that crosses the
  bridge, `deleteContents` never follows symbolic links, and the FileProvider can reach only the
  cache directory.

## Gaps in the tests worth closing with the fixes

- Resume while the native session is still recording (M1).
- `dispose()` during `start()`'s permission wait (S2).
- `end()`, then `end()` again, then `dispose()` (S3).
- `GeoError('off')` mid-walk (S1).
- `recoverJournals` racing a recorder save (S4).
- Nothing tests `WalkRecorderService` or `WalkRecorderPlugin` on the JVM: the session lifecycle,
  re-attaching, and starting a second walk while one is recording. Robolectric would cover them.
