# T05 · Android screen-off recording spike

**Verdict (emulator):** screen-off recording works. On `A15_like_API35`
(Android 15), with the screen off for 8.7 minutes, including 3 minutes of
forced deep Doze:

- **Continuity:** no gap between fixes was longer than **4.9 s** (the limit is
  30 s).
- **Distance:** the recorded distance was within **−0.53%** of the fed
  2.90 km route (the limit is ±5%).
- **Manifest:** the merged manifest has `FOREGROUND_SERVICE_LOCATION` and
  **no** `ACCESS_BACKGROUND_LOCATION`, and backups are off.

The spike also found a real problem and fixed it (next section). **Still
open:** the 40-minute walk and the battery reading on the real A15. Those
need the founder; see `real-walk-checklist.md`.

## The finding: after 5 minutes off screen, the WebView pauses IndexedDB

Run 1 recorded every fix, but **its IndexedDB (Dexie) saves stopped for
224 s**. They resumed only when the screen came back on. Logging showed why,
and every run since has repeated it to the tenth of a second:

- About **300.0 s after the page became hidden**, the WebView fires the Page
  Lifecycle `freeze` event. It fires `resume` when the screen comes back on.
- While frozen, **IndexedDB results aren't delivered**. In the final run, a
  `put` started 300.7 s after screen-off took 219 s, finishing at
  screen-on. **Timers stop too**: there were no 30 s ticks for 485 s.
- **Fixes keep arriving.** The plugin delivers them with `evaluateJavascript`
  (that's what `useLegacyBridge: true` buys). Calls from the page to native
  plugins also still get through.

So a kill with the screen off would have lost up to the whole time since
minute 5. SPEC F5 allows at most 10 s.

**Fix (in this spike):** every 5 s the page also appends new points to a
**native journal**: `OffleadNative.journalAppend`, a JSONL file in the app's
private files dir, fsynced. On the next launch, any journal points beyond the
Dexie record are folded back in (`foldJournal`). Dexie stays the store at
rest, and it catches up by itself on resume. The GIF's first frame shows the
catch-up: "saved 331 · journal 546".

- **Final run** (journal plus review fixes):
  - The longest a received fix waited before it was on disk was **7.9 s**.
  - The longest gap between persisted writes was 8.9 s. It spans the 4.9 s
    Doze hole, when no fixes arrived.
- **Kill test:** `am force-stop` after 399 s of screen-off.
  - Dexie alone held 313 points, last saved 101 s earlier.
  - The journal held 412.
  - On relaunch the app recovered 99 points and **lost 0.8 s of track**.
    Earlier kill runs lost 5.5 s and 2.7 s.

**What this means for T12, T13 and T14:** on Android, nothing that must run
during a walk can hang off timers or IndexedDB callbacks. Off-route checks,
the walk clock, saves and the notification text all have to be driven by
location callbacks or done natively. The journal, or a native buffer inside
the service, is the crash-safety path (see "T14 design notes").

## Results

Emulator `A15_like_API35`, Android 15, debug build, run on 2026-10-27, after
the review fixes and the merge with `main`. The fed route is
`fed-route.geojson`: a 2.90 km loop round Clapham Common at 4.3 km/h, one
point per 3 s of walking, fed one point per second (40.5 minutes of walking
compressed into 13.5).

| Check | Limit | Final run (journal + review fixes) | Run 1 (Dexie only) |
| --- | --- | --- | --- |
| Longest gap between fixes, whole run | ≤ 30 s | **4.9 s** ✅ (the moment deep Doze is forced) | 4.0 s ✅ |
| Gaps over 30 s | 0 | **0** ✅ | 0 ✅ |
| Screen off | ≥ 5 min | **8.7 min** ✅: 510 fixes, longest gap 4.9 s | 8.7 min: 506 fixes |
| Distance vs fed route (filtered / raw) | ±5% | **−0.53% / −0.37%** ✅ (2882 / 2887 m of 2897 m) | −0.41% / −0.23% ✅ |
| Fed points received | — | 789 of 811 (20 missed, all in ≤ 4.9 s holes) | 793 of 811 |
| Largest distance of a fix from the fed line | — | 0.22 m | 0.25 m |
| Longest page-side delivery gap (JS clock) | — | 4.9 s, so the page kept receiving fixes | 4.0 s |
| Longest a received fix waited to be persisted | ≤ 10 s | **7.9 s** ✅ | **223.4 s** ❌ |
| Longest gap between persisted writes (Dexie or journal) | ≤ 10 s | 8.9 s ✅ (spans the Doze hole) | 223.6 s ❌ |
| Longest gap between Dexie saves alone | — | 224.0 s (paused by the WebView) | 223.6 s |
| Foreground service while the screen was off | running, type `location` | ✅ `isForeground=true`, `types=0x8`, notification posted, at every check | ✅ |
| Kill after 399 s of screen-off (`kill/`) | ≤ 10 s lost | **0.8 s lost** ✅; 99 points recovered from the journal | (Dexie alone: last save 101 s before the kill) |
| Merged manifest | has `FOREGROUND_SERVICE_LOCATION`, no `ACCESS_BACKGROUND_LOCATION`, backups off | ✅ (see `merged-manifest-permissions.txt`) | — |
| 40-minute walk and battery ≤ 8% on the A15 | — | ⏳ Founder: `real-walk-checklist.md` | — |

**Doze:** the device was on battery (`dumpsys battery unplug`) with the
screen off. Forcing deep Doze (`dumpsys deviceidle force-idle deep`) caused
one ~4–5 s hole as it took effect, then fixes came at 1 Hz again. The
service didn't die in any run, so no Doze or battery-optimisation fix was
needed on the emulator. The app stayed **battery-optimised** (the default)
throughout. Samsung's own sleeping-apps rules can only be tested on the A15.

## How it was run

```sh
pnpm android:sync && (cd apps/web/android && ./gradlew assembleDebug)
apps/web/scripts/record-spike/device-setup.sh emulator-5560      # install + grant
node apps/web/scripts/record-spike/route.mjs docs/evidence/T05/fed-route.geojson
node apps/web/scripts/record-spike/drive.mjs emulator-5560 docs/evidence/T05/fed-route.geojson docs/evidence/T05
KILL_AT=420 node apps/web/scripts/record-spike/drive.mjs emulator-5560 docs/evidence/T05/fed-route.geojson docs/evidence/T05/kill
node apps/web/scripts/record-spike/analyze.mjs docs/evidence/T05            # summary.json / .csv
node apps/web/scripts/record-spike/analyze.mjs docs/evidence/T05/kill --kill docs/evidence/T05/fed-route.geojson
node apps/web/scripts/record-spike/plot.mjs docs/evidence/T05               # route-vs-track.png
apps/web/scripts/record-spike/manifest-check.sh emulator-5560 > docs/evidence/T05/merged-manifest-permissions.txt
(cd apps/web/android && ./gradlew :app:testDebugUnitTest)                 # WalkJournalTest (JVM)
EVIDENCE_TASK=T05 PORT=5174 pnpm --filter @offlead/web exec playwright test e2e/record-spike.spec.ts
```

`drive.mjs` follows this timeline (seconds after Start):

| Time | Step |
| --- | --- |
| Before Start | Unplug the battery; launch the app |
| 0 | Tap Start |
| 15 | Screenshot |
| 22 | Open the notification shade |
| 40 | Screen off (`KEYCODE_SLEEP`) |
| 200–380 | Forced deep Doze |
| 560 | Screen on; 16 s screen recording |
| 574 | Notification shade again |
| 810 | Feeding ends; Stop, Export, `adb pull`, battery reset |

Each step's time is in `drive-log.json`.

## Files

| File | What it shows | Fixed after review |
| --- | --- | --- |
| `01-before.png` | The spike screen before Start: Ready, phone checks (location and notifications granted, battery optimisation on, battery saver off) | After the merge, T06's `tokens.css` reset Tailwind's type scale, so the title and figures lost their size. Moved to T06's scale (`text-display-l`, `font-display text-title`) and recaptured |
| `02-recording.png` | Recording 15 s in: points saved and journaled every 5 s, paw icon in the status bar | Replaced "Slowest delivery" (always 0.0 s on the emulator, whose fix times run ahead of its clock) with the page-side **Longest wait** |
| `03-notification-shade.png` | The ongoing notification "Offlead is recording your walk · Tap to go back to your walk.", with the paw icon in `primary` | In the dry run the shade was empty: Android holds back a location FGS notification for up to 10 s. The shade is now opened 22 s after Start |
| `04-after-screen-on.png` | Right after 8.7 min of screen-off: 552 points, Dexie caught up ("saved 550 · journal 550"), longest gap 4.9 s | — |
| `05-before-stop.png`, `06-after-export.png` | The finished walk: 796 points, 2.88 km, and the export path under `Android/data/app.offlead/files/exports/` (debug builds only; pullable with `adb pull`) | — |
| `screen-on-and-shade.gif` | 16 s after screen-on: "saved 331 · journal 546" catching up to 550/550, the counters still climbing, then the notification in the shade (10 fps, 360 px, 208 KB) | — |
| `route-vs-track.png` | Final run: the fed route (green band) against the recorded track (berry line), with screen-off and Doze markers; fix intervals; and the Dexie save and journal intervals against the 10 s limit. The "Longest unsaved" tile is the crash-loss bound | Interval series drawn as steps, because a diagonal line misdrew the stall. Labels moved off the band captions and the limit line. The journal is drawn under a thinner Dexie line so both stay visible |
| `run1-no-journal/route-vs-track.png` | Run 1: the same, with the **224 s Dexie stall** starting 5 min after screen-off | Same fixes |
| `recorded-track.geojson` | The exported track: LineString plus per-point `times` and `accuracy`, `maxDeliveryGapMs` and `maxLagMs` | — |
| `fed-route.geojson` | The fed loop: OSM's Clapham Common outline (via Nominatim), scaled to 2.90 km and densified | A simplification spike in the outline removed |
| `summary.csv`, `summary.json` | Every number above for the final run (the CSV is the plot's table view) | Tick metric fixed to span the hidden window (it first missed the 485 s timer stop). Added the crash-loss bound, because the gap between writes overstates exposure across holes with no fixes |
| `run1-no-journal/*` | Run 1's raw data, summary and plot, kept as evidence of the stall | — |
| `kill/07-recovered-after-kill.png`, `kill/summary.json`, `kill/killed-walk.geojson` | The kill test: "Recovered 99 points from the journal", 412 points, 0.8 s lost | — |
| `logcat.txt` (and in `run1-no-journal/`, `kill/`) | The app console (`[T05] saved`, `journal`, `tick`, `visibility`, `lifecycle=freeze/resume`, `recovered`), plus ActivityManager and DeviceIdleController | — |
| `drive-log.json` | The driver's timeline: every action with its host time, the fed time of each point, and device-state snapshots (wakefulness, Doze state, FGS type, notification) | Regex for the FGS type fixed (`types=0x…`) |
| `merged-manifest-permissions.txt` | From `manifest-check.sh`: `aapt dump permissions`, the merged manifest's permissions and service, the merger's decisions, the backup attributes, rule files and FileProvider paths, and what's installed on the emulator (`pkgFlags` without `ALLOW_BACKUP`) | Service type was OR-merged to `location\|location`; fixed with `tools:replace`. Backups were on in the template; now off |
| `record-spike-{recording,stopped}--{mobile-light,mobile-dark,mobile-reduced-motion,desktop-light}.png` | The same screen on the web (`geo.web.ts`, mocked fixes) from `e2e/record-spike.spec.ts`; dark is genuinely dark | Errors with an empty message logged "Location error:" eight times. Now each code has fallback text and repeats are collapsed. Chromium's geolocation emulation reports one `unavailable` error when the override moves; all fixes are still recorded. Recaptured with T06 tokens |
| `real-walk-checklist.md` | The founder's 40-minute A15 walk, step by step | — |
| `lessons.md` | Lessons for the shared log | — |

Kept out of git: the raw screen recording (`.mp4`), the dry-run output and
the plot's HTML (in the session scratchpad).

## Review fixes (round 2)

| # | Fix | Evidence |
| --- | --- | --- |
| 1 | **Backups off.** `allowBackup="false"`, `dataExtractionRules` (every domain excluded for `cloud-backup` and `device-transfer`) and `fullBackupContent` (every domain excluded). Walks never leave the device (SPEC §13). | `merged-manifest-permissions.txt`: the merged attributes, the rule files in the APK, and `pkgFlags` without `ALLOW_BACKUP`. The emulator's Backup Manager is disabled, so `bmgr backupnow` couldn't be run without changing a system setting. |
| 2 | **Failed journal writes don't drop points.** Each append slices from the *confirmed* count when it runs, and the count only moves after a successful write. A failure is retried with the next batch; a duplicate from a partial write is dropped by `foldJournal`. The "journal" figure on screen is the confirmed count. | `RecordSpike.tsx` `appendJournal`; rerun below |
| 3 | **Exports outside the app only in debug builds.** `writeTextFile` uses `getExternalFilesDir` only when `BuildConfig.DEBUG` (enabled with `buildFeatures.buildConfig`); release builds write to `getFilesDir()/exports`. To read a private copy from a debuggable build: `adb shell run-as app.offlead cat files/exports/<name>`. | `OffleadNativePlugin.java` |
| 4 | **Stop can be retried.** In `geo.android.ts`, `stopped` is set only after `removeWatcher` resolves, concurrent stops share one call, and callbacks after a stop are ignored. The spike stays in "Recording" if Stop fails. | `geo.android.test.ts` (2 new tests) |
| 5 | **Journal hygiene.** An append starts on a fresh line if the last write was torn. A read skips torn and invalid lines: lat, lng and t must be finite, lat and lng in range, and accuracy finite and ≥ 0. Names must start with `[A-Za-z0-9]`. | `WalkJournal.java`; JVM `WalkJournalTest` (7 tests) |
| 6 | **FileProvider narrowed** to `cache-path` only (it was all of external storage). | `res/xml/file_paths.xml` |
| 7 | **Tests.** Pure `foldJournal` and `isValidPoint` in `src/spike/track.ts`, tested for duplicates, gaps, out-of-order and bad points, and idempotency. `WalkJournalTest` replaces the template `ExampleUnitTest` (run it with `./gradlew :app:testDebugUnitTest`). | `track.test.ts` (15 tests) |
| — | **Merge with `main`.** Both sides' dependencies are kept and the lockfile regenerated, with no `minimumReleaseAgeExclude` entries. Capacitor 8.5.3 is 20 days old and the plugin's 1.3.1 is 5.5 days old, both past the release-age window. The spike moved to T06's token classes, because `tokens.css` resets Tailwind's colour and radius scales and the `no-raw-hex` test failed. The first rerun's screenshots then showed that the type scale is reset too, so the title and figures had lost their size. The spike now uses T06's scale, and every Android and web screenshot was recaptured. | `pnpm install --frozen-lockfile` passes; `01`–`07` screenshots |

## T14 design notes

1. **Recover every journal on launch, not just the newest walk.**
   - List `files/journal/*.jsonl`. This needs a `journalList` plugin method.
   - For each one, `foldJournal` it into its Dexie walk.
   - Clear the journal only after that Dexie transaction has committed. The
     spike already clears on Stop only once Dexie holds the whole track.
   - Delete orphans, meaning journals with no Dexie walk. Start writes the
     Dexie record *before* the watcher starts, so an orphan means the walk
     was deleted, not lost.
2. **Strong recommendation: buffer and append each fix inside the location
   service**, on its own `HandlerThread`. Then recording survives a frozen or
   dead WebView, and correctness no longer depends on `useLegacyBridge` (the
   page just reads the journal when it's alive).
   - **Option A: fork the plugin** (1.3.1, MIT), with roughly 150 lines of
     Java changed:
     - In `BackgroundGeolocationService`, move the location callback off the
       main looper.
     - Append each fix to the journal file (buffered, fsync every ≤ 5 s).
     - Add `readJournal(since)`, and a notification update for time and
       distance (T14 needs it; today the notification text can't change
       once recording starts).
     - Set `FOREGROUND_SERVICE_IMMEDIATE` so the notification shows at once.
     - Smaller, but we maintain a fork.
   - **Option B: our own foreground service.** About 400–600 lines of
     Java/Kotlin plus tests, covering:
     - `FusedLocationProviderClient` at 1 s, high accuracy, on a
       `HandlerThread`;
     - `startForeground` with `FOREGROUND_SERVICE_TYPE_LOCATION`, started
       only from the foreground;
     - the journal, plus a live event channel to the page while it's awake;
     - notification updates, and haptic off-route nudges if T13 moves native.

     It drops the plugin altogether.
   - Either way: a location service restarted from the background can't get
     location on a "while in use" grant (Android 11+), so there's no
     `START_STICKY` recovery. Recovery stays "relaunch and fold the journal".
   - Off-route haptics can stay in JS for now. Location callbacks and plugin
     calls both still run in the frozen page, but nothing may hang off
     timers.
3. **Journal each fix as it arrives, not every 5 s.** With timers frozen, the
   spike's saves are triggered by fixes. A fix that arrives just after a save
   waits for the next fix plus 5 s, so a GPS hole stretches its exposure. In
   the final run the worst wait was 7.9 s, across the 4.9 s Doze hole. Instead:
   - append every fix (inside the service, as in item 2) without fsync, which
     already survives a process kill;
   - fsync every ≤ 5 s, to survive a power cut.
4. **fsync the directory when a journal file is created**, so the new
   directory entry survives a power cut: `Os.open(dir, O_RDONLY)` +
   `Os.fsync(fd)`, or `FileChannel.open(dir.toPath()).force(true)`. Today
   only the file is fsynced after each append.

## Notes

- The Android build opens on the spike (`server.appStartPath:
  '/?spike=record'` in `capacitor.config.ts`) until T7/T14 replace it. The
  splash and launcher icon are still Capacitor's defaults.
- The spike's distance ignores fixes worse than 30 m and steps under 5 m
  (jitter at sniff stops). Raw distance is shown alongside. On the emulator
  both are within 0.4%.
- Timestamps in the GeoJSON are fix times from the provider. The page-side
  delivery gap and the `[T05] saved/journal` lines are the proof that the
  page was alive. GPS times alone can't show it.
