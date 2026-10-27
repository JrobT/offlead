# T05 · Android screen-off recording spike

**Verdict (emulator):** screen-off recording works. On `A15_like_API35`
(Android 15), with the screen off for 8.7 minutes, including 3 minutes of
forced deep Doze:

- **Continuity:** no gap between fixes was longer than **4.7 s** (the limit is
  30 s).
- **Distance:** the recorded distance was within **−0.38%** of the fed
  2.90 km route (the limit is ±5%).
- **Manifest:** the merged manifest has `FOREGROUND_SERVICE_LOCATION` and
  **no** `ACCESS_BACKGROUND_LOCATION`.

The spike also found a real problem and fixed it (next section). **Still
open:** the 40-minute walk and the battery reading on the real A15. Those
need the founder; see `real-walk-checklist.md`.

## The finding: after 5 minutes off screen, the WebView pauses IndexedDB

Run 1 recorded every fix, but **its IndexedDB (Dexie) saves stopped for
224 s**. They resumed only when the screen came back on. Logging showed
why:

- Exactly **300.0 s after the page became hidden**, the WebView fires the
  Page Lifecycle `freeze` event. It fires `resume` when the screen comes
  back on.
- While frozen, **IndexedDB results aren't delivered**. A `put` started
  300.7 s after screen-off took 218.8 s, finishing at screen-on.
  **Timers stop too**: there were no 30 s ticks for 485 s.
- **Fixes keep arriving.** The plugin delivers them with `evaluateJavascript`
  (that's what `useLegacyBridge: true` buys). Calls from the page to native
  plugins also still get through.

So a kill with the screen off would have lost up to the whole time since
minute 5. SPEC F5 allows at most 10 s.

**Fix (in this spike):** every 5 s the page also appends new points to a
**native journal**: `OffleadNative.journalAppend`, a JSONL file in the app's
private files dir, fsynced. On the next launch, any journal points beyond the
Dexie record are folded back into Dexie. Dexie stays the store at rest, and
it catches up by itself on resume.

- **Run 2** (with the journal): the longest gap between persisted writes was
  **6.7 s**.
- **Kill test:** `am force-stop` after 399 s of screen-off. Dexie alone held
  313 points, last saved 102 s earlier. The journal held 408. On relaunch
  the app recovered 95 points and **lost 5.5 s of track**.

**What this means for T12, T13 and T14:** on Android, nothing that must run
during a walk can hang off timers or IndexedDB callbacks. Off-route checks,
the walk clock, saves and the notification text all have to be driven by
location callbacks or done natively. The journal, or a native buffer inside
the service, is the crash-safety path.

## Results

Emulator `A15_like_API35`, Android 15, debug build, run on 2026-10-27. The
fed route is `fed-route.geojson`: a 2.90 km loop round Clapham Common at
4.3 km/h, one point per 3 s of walking, fed one point per second (40.5
minutes of walking compressed into 13.5).

| Check | Limit | Run 2 (journal) | Run 1 (Dexie only) |
| --- | --- | --- | --- |
| Longest gap between fixes, whole run | ≤ 30 s | **4.7 s** ✅ (the moment deep Doze is forced) | 4.0 s ✅ |
| Gaps over 30 s | 0 | **0** ✅ | 0 ✅ |
| Screen off | ≥ 5 min | **8.7 min** ✅: 510 fixes, longest gap 4.7 s | 8.7 min: 506 fixes |
| Distance vs fed route (filtered / raw) | ±5% | **−0.38% / −0.27%** ✅ (2886 / 2890 m of 2897 m) | −0.41% / −0.23% ✅ |
| Fed points received | — | 802 of 811 (14 missed, all ≤ 4.7 s holes) | 793 of 811 |
| Largest distance of a fix from the fed line | — | 0.21 m | 0.25 m |
| Longest page-side delivery gap (JS clock) | — | 4.7 s, so the page kept receiving fixes | 4.0 s |
| Longest gap between persisted writes | ≤ 10 s | **6.7 s** ✅ | **223.6 s** ❌ |
| Longest gap between Dexie saves alone | ≤ 10 s | 224.8 s (paused by the WebView) | 223.6 s |
| Foreground service while the screen was off | running, type `location` | ✅ `isForeground=true`, `types=0x8`, notification posted, at every check | ✅ |
| Kill after 399 s of screen-off (`kill/`) | ≤ 10 s lost | **5.5 s lost** ✅; 95 points recovered from the journal | (Dexie alone: last save 102 s before the kill) |
| Merged manifest | has `FOREGROUND_SERVICE_LOCATION`, no `ACCESS_BACKGROUND_LOCATION` | ✅ (see `merged-manifest-permissions.txt`) | ✅ |
| 40-minute walk and battery ≤ 8% on the A15 | — | ⏳ Founder: `real-walk-checklist.md` | — |

**Doze:** the device was on battery (`dumpsys battery unplug`) with the
screen off. Forcing deep Doze (`dumpsys deviceidle force-idle deep`) caused
one ~4–5 s hole as it took effect, then fixes came at 1 Hz again. The
service didn't die in either run, so no Doze or battery-optimisation fix was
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
| `01-before.png` | The spike screen before Start: Ready, phone checks (location and notifications granted, battery optimisation on, battery saver off) | — |
| `02-recording.png` | Recording 15 s in: 12 points, saved and journaled every 5 s, paw icon in the status bar | Replaced "Slowest delivery" (always 0.0 s on the emulator, whose fix times run ahead of its clock) with the page-side **Longest wait** |
| `03-notification-shade.png` | The ongoing notification "Offlead is recording your walk · Tap to go back to your walk.", with the paw icon in `primary` | In the dry run the shade was empty: Android holds back a location FGS notification for up to 10 s. The shade is now opened 22 s after Start |
| `04-after-screen-on.png` | Right after 8.7 min of screen-off: 554 points, Dexie caught up ("saved 551 · journal 551"), longest gap 4.7 s | — |
| `05-before-stop.png`, `06-after-export.png` | The finished walk: 802 points, 2.89 km, the export path under `Android/data/app.offlead/files/exports/` (pullable with `adb pull`) | — |
| `screen-on-and-shade.gif` | 16 s after screen-on: the counters still climbing, then the notification in the shade (10 fps, 360 px, 216 KB) | — |
| `route-vs-track.png` | Run 2: the fed route (green band) against the recorded track (berry line), with screen-off and Doze markers; fix intervals; and the Dexie save and journal intervals against the 10 s limit | Interval series drawn as steps, because a diagonal line misdrew the stall. Labels moved off the band captions. The journal is drawn under a thinner Dexie line so both stay visible |
| `run1-no-journal/route-vs-track.png` | Run 1: the same, with the **224 s Dexie stall** starting 5 min after screen-off | Same fixes |
| `recorded-track.geojson` | The exported track: LineString plus per-point `times` and `accuracy`, `maxDeliveryGapMs` and `maxLagMs` | — |
| `fed-route.geojson` | The fed loop: OSM's Clapham Common outline (via Nominatim), scaled to 2.90 km and densified | A simplification spike in the outline removed |
| `summary.csv`, `summary.json` | Every number above for run 2 (the CSV is the plot's table view) | Tick metric fixed to span the hidden window (it first missed the 485 s timer stop) |
| `run1-no-journal/*` | Run 1's raw data, summary and plot, kept as evidence of the stall | — |
| `kill/07-recovered-after-kill.png`, `kill/summary.json`, `kill/killed-walk.geojson` | The kill test: "Recovered 95 points from the journal", 408 points, 5.5 s lost | — |
| `logcat.txt` (and in `run1-no-journal/`, `kill/`) | The app console (`[T05] saved`, `journal`, `tick`, `visibility`, `lifecycle=freeze/resume`, `recovered`), plus ActivityManager and DeviceIdleController | — |
| `drive-log.json` | The driver's timeline: every action with its host time, the fed time of each point, and device-state snapshots (wakefulness, Doze state, FGS type, notification) | Regex for the FGS type fixed (`types=0x…`) |
| `merged-manifest-permissions.txt` | `aapt dump permissions`, the merged manifest's permissions and service, the merger's decisions, and what's installed on the emulator | Service type was OR-merged to `location\|location`; fixed with `tools:replace` |
| `record-spike-{recording,stopped}--{mobile-light,mobile-dark,mobile-reduced-motion,desktop-light}.png` | The same screen on the web (`geo.web.ts`, mocked fixes) from `e2e/record-spike.spec.ts`; dark is genuinely dark | Errors with an empty message logged "Location error:" eight times. Now each code has fallback text and repeats are collapsed. Chromium's geolocation emulation reports one `unavailable` error when the override moves; all fixes are still recorded |
| `real-walk-checklist.md` | The founder's 40-minute A15 walk, step by step | — |
| `lessons.md` | Lessons for the shared log | — |

Kept out of git: the raw screen recording (`.mp4`), the dry-run output and
the plot's HTML (in the session scratchpad).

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
