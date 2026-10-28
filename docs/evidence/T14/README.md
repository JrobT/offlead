# T14 · Android walking integration

**Verdict (emulator):** the app's own native recorder records a screen-off
walk with every fix journaled on disk within milliseconds of arriving, and
survives a killed process and airplane mode. On `A15_like_API35`
(Android 15), final build, the T05 London fed route (2.90 km):

- **Screen off 11.0 minutes**, 5 of them in forced deep Doze: **longest gap
  4.7 s** (limit 30 s), **distance −0.71%** (limit ±5%), 616 fixes with the
  screen off. Every fix was in the journal **≤ 0.04 s** after its fix time.
- **Kill mid-walk** (`am force-stop` after 399 s of screen-off, page frozen):
  on relaunch, 93 points recovered from the journal, **2.4 s of track lost**
  (limit 10 s). Dexie alone had last saved 101 s before the kill.
- **Airplane mode mid-walk:** recording carried on (157 fixes in 173 s
  offline, longest gap 4.4 s), and a fresh map drew the loop's area from the
  prefetched tiles; the same view with the cache cleared is blank.
- **Notification:** "Recording your walk · 11 min · 2.5 km", current the
  moment the screen came back on after 11 minutes off.
- **Merged manifest:** `FOREGROUND_SERVICE_LOCATION`, the app's own service
  of type `location` (not exported), **no `ACCESS_BACKGROUND_LOCATION`**,
  backups off. `useLegacyBridge` and the background-geolocation plugin are
  gone.

**Still open, on the real A15 (Checkpoint D):** the 40-minute walk through
the walking screen, battery ≤ 8%, and Samsung's own app-sleeping rules. See
`real-walk-checklist.md`.

## Results

Emulator `A15_like_API35`, Android 15, debug build, 2026-10-28, driven by
`drive.mjs` with `HARNESS=walk-native` (the T14 harness page, below). The fed
route is `fed-route.geojson` (T05's: 2.90 km round Clapham Common at
4.3 km/h, one point per 3 s of walking, fed one point a second: a 40.5-minute
walk in 13.5 minutes). Run 3 is the headline; run 2 ran the same native code;
run 1 had one location-request setting different (see "Fix timing" below).

| Check                                                     | Limit                                                                       | **Run 3 (final)**                                                                                                      | Run 2 (final)                                                                  | Run 1              | T05 (plugin, page journal) |
| --------------------------------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ------------------ | -------------------------- |
| Longest gap between fixes                                 | ≤ 30 s                                                                      | **4.7 s** ✅ (as deep Doze is forced)                                                                                  | 9.5 s ✅ (in deep Doze)                                                        | 4.8 s ✅           | 4.9 s                      |
| Gaps over 30 s                                            | 0                                                                           | **0** ✅                                                                                                               | 0 ✅                                                                           | 0 ✅               | 0                          |
| Screen off                                                | ≥ 10 min                                                                    | **11.0 min** ✅, 616 fixes                                                                                             | 10.9 min, 542                                                                  | 11.0 min, 613      | 8.7 min                    |
| Forced deep Doze                                          | —                                                                           | 5 min                                                                                                                  | 5 min                                                                          | 5 min              | 3 min                      |
| Distance vs fed route (filtered / raw)                    | ±5%                                                                         | **−0.71% / +0.11%** ✅                                                                                                 | −1.20% / −0.44% ✅                                                             | −1.70% / −0.72% ✅ | −0.53% / −0.37%            |
| Fixes recorded (fed 811)                                  | —                                                                           | 761                                                                                                                    | 673                                                                            | 753                | 796                        |
| Fix time → in the journal (crash-loss bound)              | ≤ 10 s                                                                      | **0.04 s** ✅                                                                                                          | 10.7 s (one fix the provider delivered 10.7 s late in Doze; journaled in 3 ms) | 0.14 s             | 7.9 s                      |
| Journal: one line per fix                                 | —                                                                           | 761 appends, 153 fsyncs (≈ every 5 s)                                                                                  | 673                                                                            | 753                | every 5 s, from the page   |
| Dexie alone (IndexedDB paused by the frozen page)         | —                                                                           | 363 s stall from 300 s after screen-off                                                                                | 357 s                                                                          | 364 s              | 224 s                      |
| Page freeze after screen-off                              | —                                                                           | 298.5 s                                                                                                                | 302.3 s                                                                        | 298.3 s            | ~300 s                     |
| Page still receives fixes while frozen (no legacy bridge) | —                                                                           | ✅ every fix (page-side longest wait 4.7 s)                                                                            | ✅ (13.4 s)                                                                    | ✅ (4.8 s)         | ✅ (legacy bridge)         |
| Foreground service while the screen was off               | running, type `location`                                                    | ✅ `isForeground=true`, `types=0x8`, channel `walk_recording`, at all 5 checks                                         | ✅                                                                             | ✅                 | ✅                         |
| Kill after 399 s of screen-off (`kill/`)                  | ≤ 10 s lost                                                                 | **2.4 s lost** ✅; 93 of 389 points from the journal                                                                   | —                                                                              | —                  | 0.8 s                      |
| Airplane mode mid-walk (`offline/`)                       | keeps recording; map from cache                                             | ✅ 181 fixes over 3.4 min, 157 while offline, longest gap 4.4 s, −2.7% over the fed stretch*; offline map 8 cache hits | —                                                                              | —                  | —                          |
| Merged manifest                                           | `FOREGROUND_SERVICE_LOCATION`, no `ACCESS_BACKGROUND_LOCATION`, backups off | ✅ `merged-manifest-permissions.txt`                                                                                   |                                                                                |                    | ✅                         |
| 40-minute walk, battery ≤ 8% on the A15                   | —                                                                           | ⏳ Checkpoint D: `real-walk-checklist.md`                                                                              |                                                                                |                    | ⏳                         |

\* Against all 200 fed points; the recording starts about 3 points (≈ 11 m)
in.

**Fix timing.** T05's fixes all had the fed 5 m accuracy and sat within
0.22 m of the fed line: the fused provider passed the emulator's GPS fixes
straight through. In every T14 run they're smoothed (varying accuracy, up to
4–7 m off the line at corners). It isn't the new request: an A/B with the
plugin's exact request (deprecated `LocationRequest`, `setMaxWaitTime(1000)`)
gives the same (90 s with 50 s of forced deep Doze: 6 of 81 fixes at exactly
5 m, longest interval 4.3 s; ours: 6 of 79, 4.7 s). The emulator's Google
Play services updated at 17:05 on 27 Oct, after T05's final run at 13:00.
Run 1 asked for updates no faster than the interval
(`setMinUpdateIntervalMillis(1000)`); the final build uses a sixth of it, as
the plugin did on the founder's real walk, so every fix comes through as it
arrives. Distances stay well inside ±5% either way.

**Doze:** on battery (`dumpsys battery unplug`), screen off, deep Doze forced
with `dumpsys deviceidle force-idle deep`: one 4–10 s hole as it takes
effect, then fixes at 1 Hz again. The service never died, and the app stayed
battery-optimised (the default) throughout.

## The design: the app's own recorder (decision 43)

**Choice: a minimal foreground location service of our own
(`WalkRecorderService` + `WalkRecorderPlugin`), seeded from the
background-geolocation plugin's code (1.3.1, MIT; the licence is inlined in
the Java).** The npm plugin is gone. Why not a straight fork (Option A):

- **Its lifecycle is the opposite of what decision 43 needs.** The plugin
  binds its service to the activity and stops it on `onUnbind` and on the
  activity's `onDestroy`. Recording must not depend on the page.
- **Its fixes go through the main thread** (`LocalBroadcastManager` → main
  looper → saved call → bridge). The journal belongs before all of that.
- **Its notification is fixed at start.** T14 needs live time and distance.
- So "Option A" would have rewritten both classes anyway. Ours are about 850
  lines with comments (service 590, plugin 258), plus `WalkStats` (124) and
  the journal writer, with none of the fork's exported service,
  `tools:replace` merge workaround, or need for the legacy bridge (plugin
  issue #89).

How a fix travels:

```
FusedLocationProvider (1 s, high accuracy)
  └─ "walk-recorder" HandlerThread (the service's own looper)
       1. WalkJournal.Writer.append  → one write() per fix: in the kernel, survives a kill
                                       fsync at most every 5 s: a power cut loses ≤ 5 s
                                       new file: fsync the file and its directory
       2. WalkStats.add              → notification distance (20 m / 15 km/h gates, 5 m steps)
       3. notification               → only when "{time} · {distance}" changes;
                                       ≤ 1 a minute with the screen off, refreshed on screen-on
       4. listeners → WalkRecorderPlugin
            └─ bridge.triggerWindowJSEvent("offleadwalkfix")  (evaluateJavascript)
                 └─ geo.android.ts → onPoint   (a jump in fix numbers → replay from the journal)
```

- **The page reads the journal on resume or launch** (`geo.journal.list /
read / clear`), and gets live fixes while it runs. Live fixes are sent with
  `evaluateJavascript`, not the plugin bridge, because a frozen page still runs
  scripts but holds the bridge's WebMessages (T05). So T13's off-route haptic
  still fires with the screen off. That's a nicety: nothing depends on it.
- **Recording outlives the activity.** The service is started as well as
  bound; swiping the app away or losing the activity doesn't stop it. A new
  page that calls `geo.watch` with the same `walkId` re-attaches (same
  session, same journal). After a kill there's nothing to re-attach to: no
  `START_STICKY`, because a location service restarted from the background
  gets no location on a "while in use" grant. Resuming a killed walk
  continues the same journal file, and the notification's time and distance
  carry on from it.
- **Notification text is a template**: `{time}` ("12 min"), `{distance}`
  ("850 m", "2.9 km", core's rules) and `{distance_mi}` ("1.8 mi") are filled
  natively. Defaults (`strings.xml`): "Recording your walk" / "{time} ·
  {distance}". `geo.updateNotification(title, text)` replaces both templates.
  Channel `walk_recording`, default importance with no sound or vibration
  (low files it under "Silent"); `FOREGROUND_SERVICE_IMMEDIATE`, so it shows at
  once (T05 waited 10 s for it).
- **Never a coordinate in a log**, and only in debug builds:
  `android-logging.test.ts` checks every Java source (lessons, APK).

### The contracts, as implemented

| Contract (`lib/platform/types.ts`) | Android behaviour                                                                                                                                                                                                                                                                                                                               |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GeoWatchOptions.walkId`           | The recorder journals every fix to `files/journal/<walkId>.jsonl`. Without it (the T5 spike) there's no journal.                                                                                                                                                                                                                                |
| `watch()` resolves                 | Once the service is recording (or re-attached). Rejects `denied` (no permission), `unavailable` (Location off; **fix/goal adds an `off` code, map `LOCATION_OFF` there on merge**), `failed`.                                                                                                                                                   |
| `onError`                          | Only when the phone's Location is switched off mid-walk; a passing loss of signal is not an error.                                                                                                                                                                                                                                              |
| `journal.list()`                   | Walk ids with a journal (`OffleadNative.journalList`).                                                                                                                                                                                                                                                                                          |
| `journal.read(id)`                 | Valid points, sorted by time.                                                                                                                                                                                                                                                                                                                   |
| `journal.clear(id)`                | Deletes the file. **If the recorder is still recording that walk and no watch in this page is attached to it** (app swiped away, relaunched, and the walk is being saved), it stops the recording first. With a watch attached it only empties the journal: the recorder starts a fresh file with its next fix (`Writer` notices the deletion). |
| `updateNotification(title, text)`  | Replaces the templates; a no-op when not recording.                                                                                                                                                                                                                                                                                             |

**For T12:** write the Dexie draft, then `geo.watch({ background: true,
walkId })` (leave the notification options out for the defaults). On launch,
fold every journal. Clear a journal **after the walk's final commit** or for
an orphan; if the launch screen clears before the user picks "Resume", Resume
starts a new recording (a short gap) instead of re-attaching. For pause, call
`updateNotification('Walk paused', 'Tap to go back to your walk.')` and the
default templates again on resume: the native clock keeps counting through a
pause. Miles users: `'{time} · {distance_mi}'`.

## The tile cache (airplane mode)

- **What MapLibre reads offline:** MapLibre has no persistent cache, and the
  WebView's HTTP cache isn't enough (OpenFreeMap's TileJSON is `max-age=3600`,
  so a map started offline more than an hour later fails outright; tiles never
  viewed online aren't there; the cache evicts as it likes). So:
  - `prefetchLoopTiles(loop)` puts the TileJSON, the loop's box plus 750 m at
    z10–14 (OpenFreeMap stops at 14; MapLibre overzooms it for street level)
    and the styles' glyph ranges (Latin, Latin Extended-A, punctuation) into
    Cache Storage `offlead-tiles-v1`. About 20 tiles and 6 glyph ranges a
    loop; the oldest entries go past 800. It never throws or blocks.
  - `WalkMap`'s `transformRequest` rewrites OpenFreeMap URLs to
    `offlead-cache://`, and a MapLibre protocol handler answers: the TileJSON
    network-first (cached on success), tiles and glyphs cache-first.
  - Android app only (`tileCacheEnabled()`); the web map is unchanged.

## PowerNotice

Android only; nothing on the web. While Battery saver is on: "Battery saver is
on. It can stop recording while your phone is in your pocket." with a
**Battery settings** button. On a Samsung that hasn't set Offlead's battery to
Unrestricted (`isIgnoringBatteryOptimizations`): a one-off tip, "Keep Offlead
awake on walks. Samsung phones can put apps to sleep. In App info, open
Battery and choose Unrestricted.", with **Open App info** and **Got it**. It
rechecks every 30 s while visible and when the page comes back. **The copy is
new and needs founder sign-off** (DESIGN.md §9 has no line for it).

## Airplane mode and the map (`offline/`)

The run starts from a cleared app (`pm clear`), so the only tile copies are
what this walk prefetches (into Cache Storage, `no-store`, so not into the
WebView's HTTP cache) and what the map itself showed online (which the
WebView's HTTP cache keeps). Then, with airplane mode on:

| Step                                                                  | Map                                                                                  | Tile requests                                                                                          |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| Start (online): prefetch                                              | —                                                                                    | `[map] prefetch: 23 wanted, 0 cached, 23 fetched, 0 failed`                                            |
| Reload the map, zoom out to 11.5 (a zoom the map never showed online) | `10-airplane-cached-zoom-11.png`: drawn                                              | 6 cache hits, 1 fetch (the TileJSON, from the HTTP cache), 1 failed (a z11 tile past the 750 m margin) |
| Back to the loop                                                      | `11-airplane-cached-loop.png`: drawn                                                 | 8 cache hits                                                                                           |
| **Control:** clear the tile cache, reload, zoom out to 11.5           | `12-airplane-no-cache-zoom-11.png`: **blank** except the patch the map showed online | 0 cache hits; 18 failed (z11 and its parents down to z1)                                               |
| Control, back to the loop                                             | `13-airplane-no-cache-loop.png`: drawn from the WebView's HTTP cache                 | 5 fetches (HTTP cache)                                                                                 |
| Still offline at the end                                              | `14-airplane-still-recording.png`: 176 points                                        | —                                                                                                      |

So the prefetch is what draws the area offline. The WebView's HTTP cache
also keeps tiles the map has shown, which helps, but it doesn't cover zooms
or corners not yet viewed, it evicts as it likes, and the TileJSON in it
goes stale after an hour (`max-age=3600`), after which a map started offline
fails outright. Our cached copy has no expiry.

**Found on the way:** in the app `navigator.onLine` stays `true` in airplane
mode. Android WebView only changes it when the app calls
`WebView.setNetworkAvailable`, and nothing does. `useLoops` and the API
client check `navigator.onLine` for "offline". Fixing it needs
`ACCESS_NETWORK_STATE` and a connectivity callback in `MainActivity`; I
didn't make that change (it's outside T14 and adds a permission). With no
fallback configured, the map's failover only marks the basemap `failed` and
keeps drawing what it has.

## How it was run

```sh
pnpm install --frozen-lockfile
export JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home ANDROID_HOME=$HOME/Library/Android/sdk
VITE_DEV_PAGES=true pnpm --filter @offlead/web android:sync && (cd apps/web/android && ./gradlew assembleDebug)
(cd apps/web/android && ./gradlew :app:testDebugUnitTest)                    # 19 JVM tests
apps/web/scripts/record-spike/device-setup.sh emulator-5560                  # install + grant
R=docs/evidence/T14/fed-route.geojson; D=apps/web/scripts/record-spike
HARNESS=walk-native node $D/drive.mjs emulator-5560 $R docs/evidence/T14
HARNESS=walk-native KILL_AT=420 node $D/drive.mjs emulator-5560 $R docs/evidence/T14/kill
HARNESS=walk-native OFFLINE=1 node $D/drive.mjs emulator-5560 $R docs/evidence/T14/offline
node $D/analyze.mjs docs/evidence/T14
node $D/analyze.mjs docs/evidence/T14/kill --kill $R
node $D/walk-stats.mjs docs/evidence/T14/offline/recorded-track.geojson 713
PLOT_T14=1 PLOT_TITLE="T14 · …" node $D/plot.mjs docs/evidence/T14
$D/manifest-check.sh emulator-5560 > docs/evidence/T14/merged-manifest-permissions.txt
```

- **The harness, `/dev/walk-native`** (`src/dev/WalkNative.tsx`, dev builds
  only) does with the contracts what the walking screen will: on launch it
  re-attaches to a running recording, folds every journal into its Dexie
  walk, clears it after the commit and deletes orphans; Start writes the
  Dexie draft, then `geo.watch({ background: true, walkId })`, prefetches
  the loop and updates the notification once ("· test loop"); Stop folds the
  journal in, commits and clears. It also shows the map with the live track,
  the tile cache counts and `PowerNotice`.
- **`drive.mjs`** (T05's) gained `HARNESS` (opens the page over CDP after
  each launch; logs the recorder's `OffleadWalk` lines; the T14 plan: screen
  off 40 → 700 s, deep Doze 200 → 500 s, the shade again after screen-on) and
  `OFFLINE=1` (above). `analyze.mjs` reads `[T14]` and `[walk]` lines.

| Time (s after Start) | Step                                                  |
| -------------------- | ----------------------------------------------------- |
| Before               | Unplug the battery, launch, open the harness          |
| 0                    | Start                                                 |
| 15 / 22              | Screenshot / notification shade                       |
| 40                   | Screen off                                            |
| 200–500              | Forced deep Doze                                      |
| 700                  | Screen on; 706 screenshot; 714 the shade again        |
| 810                  | Feeding ends; Stop, Export, `adb pull`, battery reset |

## Files

| File                                                                                                   | What it shows                                                                                                                |
| ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `01-before.png`                                                                                        | The harness before Start: the T05 loop on the map, through the cache protocol                                                |
| `02-recording.png`                                                                                     | 15 s in: points and distance counting, paw icon in the status bar                                                            |
| `03-notification-shade.png`                                                                            | 22 s in: "Recording your walk · 0 min · 70 m", shown at once (no 10 s FGS delay)                                             |
| `04-after-screen-on.png`                                                                               | Just after 11 min off: 657 points, "saved 656" (Dexie caught up), 2.49 km                                                    |
| `05-before-stop.png`, `06-after-export.png`                                                            | The finished walk and its export path                                                                                        |
| `08-notification-after-screen-on.png`                                                                  | "11 min · 2.5 km · test loop": current the moment the screen is on (the page's `updateNotification` added "test loop")       |
| `route-vs-track.png`, `summary.json`, `summary.csv`                                                    | Run 3: fed route vs track, fix intervals, and Dexie vs journal write intervals                                               |
| `recorded-track.geojson`, `drive-log.json`, `logcat.txt`                                               | Run 3's raw data (`[T14]` page lines, `[walk]` recorder lines: counts and lags only, never a coordinate)                     |
| `run2/`                                                                                                | Run 2, the same build: the 9.5 s Doze hole and the one 10.7 s provider delay                                                 |
| `run1-min-interval/summary.json`                                                                       | Run 1, `setMinUpdateIntervalMillis` = the interval                                                                           |
| `kill/07-recovered-after-kill.png`, `kill/summary.json`, `kill/killed-walk.geojson`, `kill/logcat.txt` | The kill test: "Recovered 93 points from the journal (389 in all)", 2.4 s lost                                               |
| `offline/09…14-*.png`, `offline/recorded-track.geojson`, `offline/logcat.txt`                          | Airplane mode: the cached and control maps, and the recording that carried on                                                |
| `merged-manifest-permissions.txt`                                                                      | `aapt` permissions, the merged manifest's permissions and service, merger decisions, backup attributes, and what's installed |
| `fed-route.geojson`                                                                                    | T05's fed route (London only)                                                                                                |
| `real-walk-checklist.md`                                                                               | Checkpoint D on the A15, step by step                                                                                        |

Map screenshots are scaled to 540 × 1200; the notification shades are full
size. Kept out of git: the screen recordings and the plot's HTML.

## Tests

- `geo.android.test.ts` (20): watch with walk id and notification, live fixes
  mapped and deduplicated, replay from the journal when fix numbers jump
  (in order, live fixes held meanwhile), carrying on if the journal can't be
  read, Location switched off vs a passing loss of signal, stop retry and
  late fixes, permissions, `journal.list/read/clear` (clear stops a recording
  nobody watches, and leaves a watched one running), `updateNotification`,
  `currentPosition` error mapping.
- `prefetch.test.ts` (16): cache URLs, area tiles and glyphs (and that the
  font list matches both styles), prefetching only what's missing, `no-store`,
  failures never stored, offline with and without a cached TileJSON, the
  read path MapLibre uses offline, pruning.
- `PowerNotice.test.tsx` (6) and `android-logging.test.ts` (3: the Java logs
  only through a debug-only helper, never with a coordinate; lessons, APK).
- JVM (19): `WalkJournalTest` (writer: per-fix appends visible before fsync,
  fsync at most every 5 s, continuing a torn journal, a deleted file
  replaced, decimal point in any locale, `list`, directory fsync) and
  `WalkStatsTest` (distance gates, jitter, formats, templates).

## Needs the real A15, and risks

- **Checkpoint D** (`real-walk-checklist.md`): 40 minutes in a pocket,
  through the walking screen (T12), battery ≤ 8%, ±5%. Samsung's sleeping
  apps can only be tested there; the tip in `PowerNotice` is ready if the
  first walk fails.
- **Live fixes to a frozen page** rely on `evaluateJavascript` still running
  scripts in a frozen WebView (T05 and T14 both saw it). If a WebView update
  stopped that, T13's screen-off haptic would stop; the track wouldn't,
  because the journal doesn't depend on the page.
- **The WebView's `navigator.onLine` is always `true`** (above).
- **Notification distance is an estimate** (WalkStats' simple gates); the
  summary uses core's `trackFilter`. On the emulator they differ by under
  1%. The native clock also keeps counting through a pause (T12 can change
  the text).
- **A recording outlives the app being swiped away.** That's deliberate, but
  it means `journal.clear` on a walk nobody is watching stops it (see the
  contract table). If T12 clears at launch before "Resume", Resume starts a
  new recording a few seconds later rather than re-attaching.
- **Debug builds log coordinates through Capacitor, not through our code:**
  its bridge writes plugin replies to logcat (`Capacitor/Console`), so a
  `journalRead` reply appears there in full. The committed logcats hold only
  the fed London route. On the A15 the Checkpoint D logcat holds the real
  walk, so the checklist keeps it out of git. Release builds don't log
  (Capacitor's default `loggingBehavior: 'debug'`).
- **New copy** (notification, PowerNotice) needs founder sign-off.

## Lessons for the shared log

| Task | What we learned                                                                                                                                                            | Rule                                                                                                                                                        |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T14  | The emulator's Google Play services updated overnight and began smoothing fused fixes. T05's "fix within 0.22 m of the fed line" no longer holds, for the old request too. | Before blaming new code for a change in emulator GPS behaviour, A/B it against the old request on the same image, and note the GMS version and update time. |
| T14  | A WebView page frozen with the screen off still runs `evaluateJavascript`, while the bridge's WebMessages wait for resume.                                                 | Push must-arrive native events as window events through `evaluateJavascript` (`bridge.triggerWindowJSEvent`); don't depend on `useLegacyBridge`.            |
| T14  | A notification channel's importance can't be changed after it's created; `IMPORTANCE_LOW` filed the walk under "Silent".                                                   | Settle a channel's importance before it ships; to change it later, use a new channel id and delete the old one.                                             |
| T14  | The prefetch's own `fetch()` calls also filled the WebView's HTTP cache, so the first offline control still drew the map.                                                  | Prove an offline cache with a cleared app, `no-store` prefetches, and a view the map never showed online.                                                   |
| T14  | Android WebView's `navigator.onLine` stays `true` offline unless the app calls `setNetworkAvailable`.                                                                      | Don't trust `navigator.onLine` in the Android app until `MainActivity` wires it to connectivity.                                                            |
