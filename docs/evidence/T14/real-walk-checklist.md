# Checkpoint D: the 40-minute screen-off walk on the A15

This is the test the emulator can't do: **a real 40-minute walk with the
screen off, phone in a pocket, through the app**, recorded by T14's native
recorder. It passes when all of these hold:

| Check                                       | Pass                                                                |
| ------------------------------------------- | ------------------------------------------------------------------- |
| Battery at the start                        | **above 60%** (and not charging during the walk)                    |
| Battery used over the walk                  | **8 percentage points or fewer**                                    |
| Recorded distance against the loop's length | **within ±5%**                                                      |
| Longest gap between fixes                   | **30 s or less**                                                    |
| The notification                            | showed time and distance throughout, and was still there at the end |

Allow about 1 hour 15 minutes: 15 minutes of setup, the walk, then 15 minutes
to export and check. The Orchestrator runs the commands on the Mac (it holds
the A15 lock); the founder walks. Commands run from the repo root.

Nothing from this walk goes into git except numbers: **no track, no
screenshot of the map, no address, postcode, coordinates or place names, and
no device serial.** Keep the files under `pipeline/out/checkpoint-d/` in the
main checkout (git-ignored) and copy only the summary numbers into the README.

**`logcat.txt` and `walk.geojson` from this walk hold your coordinates.**
The export is the track itself, and in debug builds Capacitor writes plugin
replies to logcat, including the journal reads. They stay in
`pipeline/out/checkpoint-d/` and are never committed, pasted into a chat or
uploaded. (Release builds log nothing of the kind.)

## 1. Before you leave (at the desk)

1. **Pick the loop.** Generate a ~40-minute loop from home in the app, as you
   would on any day, and note its length from the card (for example
   "2.9 km"). That's the planned distance.
2. **Charge the phone** to well above 60% (80% or more is comfortable).
3. **Build the app** from the branch that has T12 (the walking screen) and
   T14, with the dev pages on, so the export harness is in the build:

   ```sh
   pnpm install --frozen-lockfile
   export JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home
   export ANDROID_HOME=$HOME/Library/Android/sdk
   VITE_DEV_PAGES=true pnpm --filter @offlead/web android:sync
   (cd apps/web/android && ./gradlew assembleDebug)
   ```

   If T12 isn't merged yet, the walk can be recorded with T14's harness
   instead (`/dev/walk-native`, step 4 below). It runs the same recorder, but
   it isn't "through the UI", so Checkpoint D then still needs a rerun.

4. **Connect the A15 over USB** (Auto Blocker off; see the plan's gotchas),
   unlock it and read its serial with `~/Library/Android/sdk/platform-tools/adb
devices`. Use it as `<serial>` below, and never write it down.
5. **Install and grant:**

   ```sh
   apps/web/scripts/record-spike/device-setup.sh <serial>
   ```

   The background-location count it prints **must be 0**.

6. **Keep the whole walk in logcat:**

   ```sh
   ADB=~/Library/Android/sdk/platform-tools/adb
   $ADB -s <serial> logcat -G 16M && $ADB -s <serial> logcat -c
   ```

## 2. Phone settings (One UI)

Walk the **first** time with Samsung's defaults, because that's what users
have. The app shows a one-off tip about Unrestricted battery on Samsung
phones; tap **Got it** for this walk rather than following it.

| Setting                       | Where                                        | First walk                                                                      | Only if the first walk fails      |
| ----------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------- | --------------------------------- |
| App battery                   | Settings › Apps › Offlead › Battery          | **Optimised** (default)                                                         | Unrestricted                      |
| Sleeping apps                 | Settings › Battery › Background usage limits | Offlead **not** in "Sleeping" or "Deep sleeping" apps                           | Add to "Never auto sleeping apps" |
| Power saving                  | Quick settings                               | **Off** (the walking screen warns if it's on)                                   | Off                               |
| Location                      | Settings › Location                          | On, with Google Location Accuracy on                                            | —                                 |
| Offlead's location permission | Settings › Apps › Offlead › Permissions      | "Allow only while using the app" (**"Allow all the time" must not be offered**) | —                                 |
| Offlead's notifications       | Settings › Apps › Offlead › Notifications    | Allowed                                                                         | —                                 |

## 3. Battery reading, just before you unplug

```sh
OUT=$(git rev-parse --path-format=absolute --git-common-dir)/../pipeline/out/checkpoint-d
mkdir -p "$OUT"
$ADB -s <serial> shell dumpsys batterystats --reset
$ADB -s <serial> shell dumpsys battery | tee "$OUT/battery-before.txt"
```

Check `level:` is **above 60**, note the time, then **unplug**.

## 4. Start the walk

1. At the start of the loop, open Offlead, choose the goal and the loop, and
   tap **Start walk**. (Harness instead: the Orchestrator opens
   `/dev/walk-native` over CDP before you leave, and you tap **Start**.)
2. Within a couple of seconds the notification **"Recording your walk"**
   appears, with the time and distance ("0 min · 0 m"). Pull the shade down to
   check.
3. Press the side button to turn the screen off and pocket the phone.

## 5. During the walk

- Walk the loop at your normal pace, sniff stops included.
- **Keep the screen off.** Don't unlock the phone or open the app.
- Don't swipe the notification away, and don't turn on power saving.
- Note anything odd and when: a Samsung "app using battery" message, the
  notification vanishing, the phone getting warm.
- Optional, once, about halfway: wake the screen without unlocking and look
  at the lock-screen notification. The time and distance should be current
  (they refresh within a second of the screen coming on). Then screen off
  again.

## 6. At the end

1. Unlock the phone and open Offlead. Before ending, note the time and
   distance on screen and in the notification; take a screenshot of the
   **notification shade only** (side + volume down).
2. End the walk as the app offers (End → summary). Note the summary's time
   and distance.
3. Plug the USB cable back in, and straight away:

   ```sh
   $ADB -s <serial> shell dumpsys battery | tee "$OUT/battery-after.txt"
   $ADB -s <serial> shell dumpsys batterystats app.offlead > "$OUT/batterystats.txt"
   $ADB -s <serial> logcat -d -v epoch 'OffleadWalk:V' 'Capacitor/Console:V' 'ActivityManager:I' '*:S' > "$OUT/logcat.txt"
   ```

## 7. Export the track

Open the harness (it only exports; it doesn't start anything) and export the
last walk:

```sh
PID=$($ADB -s <serial> shell pidof app.offlead)
$ADB -s <serial> forward tcp:9347 localabstract:webview_devtools_remote_$PID
# In chrome://inspect (or any CDP client): location.assign('/dev/walk-native')
# Then tap "Export GeoJSON" on the phone; the screen shows the path.
$ADB -s <serial> pull /storage/emulated/0/Android/data/app.offlead/files/exports/walk-<id>.geojson "$OUT/walk.geojson"
$ADB -s <serial> forward --remove tcp:9347
```

## 8. Check it

```sh
node apps/web/scripts/record-spike/walk-stats.mjs "$OUT/walk.geojson" <loop-length-in-metres>
grep -c '\[walk\] journal points=' "$OUT/logcat.txt"            # one line per journaled fix
grep -E '\[walk\] journal .*screen=off' "$OUT/logcat.txt" | tail -1   # fixes kept coming with the screen off
grep -E 'lifecycle=(freeze|resume)|availability' "$OUT/logcat.txt"
```

- `walk-stats.mjs` gives the **longest gap**, every gap over 30 s and the
  **distance error** (the export also carries the loop's length when the walk
  came from a loop, so the length argument is optional then).
- **Battery used** = `level:` before − `level:` after. Pass at 8 or fewer.
- The `[walk] journal` lines are the native journal: one per fix, with the
  screen state. Their count should match the walk's points (± the few the
  page dedupes). A hole in them while GPS times continue would be a recorder
  bug; report it.
- `lifecycle=freeze` about 5 minutes after the screen went off is expected
  and harmless now: the recorder doesn't need the page.

## 9. Write it down

Add a "Checkpoint D (A15)" section to `docs/evidence/T14/README.md` with
numbers only: the date; One UI and Android versions; the battery setting and
sleeping-apps state; loop length, recorded distance and error %; points,
duration, longest gap and gaps over 30 s; battery before, after and used;
whether the notification stayed current; anything odd.

## If something fails

Capture these first:

```sh
$ADB -s <serial> shell dumpsys activity services app.offlead > "$OUT/services.txt"
$ADB -s <serial> logcat -d -b events | grep -i -E 'am_kill|am_proc_died|offlead' > "$OUT/kills.txt"
$ADB -s <serial> shell run-as app.offlead ls -l files/journal
```

- **The notification vanished and the track stops partway:** Samsung killed
  the app. Relaunch it: the walking screen offers "Resume or save your walk?"
  and folds the journal in, so the track up to the kill is kept. Then walk
  again with Unrestricted battery and Offlead in "Never auto sleeping apps",
  and report both runs: it tells us how firmly the Samsung tip must be shown.
- **Gaps over 30 s but the notification stayed:** GPS, not the app. Note
  where (trees, buildings, underpass) in words only.
- **Distance more than 5% off:** look at the accuracies in the export
  (`properties.accuracy`) and report the raw and filtered distances
  (`walk-stats.mjs` prints both).
- **Battery over 8%:** attach `batterystats.txt` totals (not the file) and
  the screen-on time; check power saving and the screen really stayed off.
