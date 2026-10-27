# T5 real walk on the Samsung Galaxy A15: checklist

This is the acceptance test the emulator can't do: a **40-minute walk with
the screen off**, on the real phone, in a pocket. It passes when:

- the track has **no gap longer than 30 s**;
- the recorded distance is **within ±5%** of the route you walked;
- the battery drops by **8% or less** over the walk.

Allow about 1 hour: 10 minutes of setup, the 40-minute walk, then 10 minutes
to export and check. All commands run from the repo root on the Mac.

## 1. Before you leave (at the desk)

1. **Plan the route.** Pick a loop of about 2.9 km whose length you know.
   You could use the Clapham Common loop in `fed-route.geojson` (2.90 km), or
   draw your own on a map site and note its length. Write the length down;
   it's what the recording is measured against.
2. **Charge the phone** to at least 80%.
3. **Build the app** (the T5 branch):

   ```sh
   pnpm install
   export JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home
   pnpm android:sync
   (cd apps/web/android && ./gradlew assembleDebug)
   ```

4. **Connect the A15 over USB.** Unlock it and accept "Allow USB debugging?".
   Then find its serial:

   ```sh
   ~/Library/Android/sdk/platform-tools/adb devices
   ```

   Use that serial as `<serial>` below. Tell the Orchestrator you hold the
   A15 lock.

5. **Install it and grant permissions:**

   ```sh
   apps/web/scripts/record-spike/device-setup.sh <serial>
   ```

   This grants location and notifications so no dialogs interrupt the test.
   It also prints a background-location count, which **must be 0**.
   - To test the real prompts instead, skip the grants: uninstall, then
     install with `pnpm android:run`. On the first Start, choose **"While
     using the app"** for location and **"Allow"** for notifications.

6. **Make logcat keep the whole walk.** By default the buffer is too small
   for 40 minutes:

   ```sh
   ~/Library/Android/sdk/platform-tools/adb -s <serial> logcat -G 16M
   ~/Library/Android/sdk/platform-tools/adb -s <serial> logcat -c
   ```

## 2. Phone settings to check (One UI)

Do the **first walk with Samsung's defaults**, because that's what real
users have. Only change them for a second walk if the first one fails.

| Setting | Where | First walk | If the first walk fails |
| --- | --- | --- | --- |
| App battery | Settings › Apps › Offlead › Battery | **Optimised** (default) | Unrestricted |
| Sleeping apps | Settings › Battery › Background usage limits | Offlead **not** in "Sleeping apps" or "Deep sleeping apps" | Add Offlead to "Never auto sleeping apps" |
| Put unused apps to sleep | Same screen | Leave as it is, and note whether it's on or off | — |
| Power saving | Quick settings, or Settings › Battery | **Off** | Off |
| Location | Settings › Location | On; "Improve accuracy" (Google Location Accuracy) on | — |
| Offlead's location permission | Settings › Apps › Offlead › Permissions › Location | "Allow only while using the app". **"Allow all the time" must not be offered at all**, because the app never asks for it. | — |
| Offlead's notifications | Settings › Apps › Offlead › Notifications | Allowed | — |

The spike screen's **Phone checks** panel shows location, notifications,
battery optimisation and power saving. Battery optimisation reads "on" when
the app is Optimised.

## 3. Battery reading before the walk

Do this just before you unplug:

```sh
~/Library/Android/sdk/platform-tools/adb -s <serial> shell dumpsys batterystats --reset
~/Library/Android/sdk/platform-tools/adb -s <serial> shell dumpsys battery | tee docs/evidence/T05/a15-battery-before.txt
```

Note the `level:` value and the time. **Unplug the USB cable.** The phone
must not charge during the walk.

## 4. Start

1. Go outside to the start of the route. Open **Offlead**, which opens on the
   "Screen-off recording" spike screen.
2. Stand still for about 30 seconds so the GPS gets a fix.
3. Tap **Start**. The status changes to "Recording" and Points starts
   counting.
4. Within about 10 seconds, the notification **"Offlead is recording your
   walk"** appears. Pull down the shade to check it's there. Android delays
   the notification for some foreground services, so give it the full 10
   seconds.
5. Press the side button to turn the screen off, and put the phone in your
   pocket.

## 5. During the walk

- Walk the planned route at a normal dog-walk pace, sniff stops included.
- **Keep the screen off for the whole walk.** Don't unlock the phone or open
  the app.
- Don't swipe the notification away. Android 14 and later lets you, and
  that's a separate test.
- Don't turn on power saving.
- Note anything unusual and when it happened: a Samsung "app using battery"
  warning, the notification disappearing, the phone getting warm.

## 6. Finish and export

1. Back at the start point, take the phone out, unlock it, and open Offlead.
2. Note the **Points** (with "saved" and "journal" counts), **Distance**,
   **Longest gap** and **Longest wait** figures. A quick screenshot (side +
   volume down) helps. "Saved" catches up with "Points" within about 5 s of
   the screen coming on.
3. Tap **Stop**, then **Export GeoJSON**. The screen shows the saved path,
   which looks like
   `/storage/emulated/0/Android/data/app.offlead/files/exports/walk-<id>.geojson`.
4. Plug the USB cable back in.

## 7. Battery reading and files after the walk

Run these straight away, before the phone charges much:

```sh
ADB=~/Library/Android/sdk/platform-tools/adb
$ADB -s <serial> shell dumpsys battery | tee docs/evidence/T05/a15-battery-after.txt
$ADB -s <serial> shell dumpsys batterystats app.offlead > docs/evidence/T05/a15-batterystats.txt
$ADB -s <serial> exec-out screencap -p > docs/evidence/T05/a15-after.png
$ADB -s <serial> logcat -d -v epoch 'Capacitor/Console:V' 'ActivityManager:I' '*:S' > docs/evidence/T05/a15-logcat.txt
$ADB -s <serial> shell ls /storage/emulated/0/Android/data/app.offlead/files/exports/
$ADB -s <serial> pull /storage/emulated/0/Android/data/app.offlead/files/exports/walk-<id>.geojson docs/evidence/T05/a15-walk.geojson
```

This path is for the **debug** build used here. A release build keeps exports
private in `files/exports/` inside the app's data directory, which only the
app can read. If `pull` is refused, or the shown path starts with
`/data/user/0/app.offlead/`, read the file as the app instead (debuggable
builds only):

```sh
$ADB -s <serial> shell run-as app.offlead cat files/exports/walk-<id>.geojson > docs/evidence/T05/a15-walk.geojson
# or, for the external copy:
$ADB -s <serial> shell run-as app.offlead cat /storage/emulated/0/Android/data/app.offlead/files/exports/walk-<id>.geojson > docs/evidence/T05/a15-walk.geojson
```

The walk itself never goes to Google backups or device transfer: the app
opts out of both.

**Battery used** is the `level:` before minus the `level:` after. It passes
at 8 points or fewer.

## 8. Check the track

```sh
node apps/web/scripts/record-spike/walk-stats.mjs docs/evidence/T05/a15-walk.geojson <planned-length-m>
```

This prints the point count, the duration, the distance, the **longest gap**,
every gap over 30 s, and the **distance error** against your planned length.
To compare the track on a map, drag `a15-walk.geojson` onto
[geojson.io](https://geojson.io). It's your own walk, so only do this if
you're happy to upload it. Alternatively, open it in any GIS tool.

What to expect in the logs. This is what the emulator showed (see README):

```sh
grep -E "\[T05\] (journal|saved|lifecycle|visibility)" docs/evidence/T05/a15-logcat.txt
```

- `[T05] journal points=…` about **every 5 s for the whole walk**, including
  with `visibility=hidden`. That's the native journal, and it's what keeps
  the walk safe if the app is killed. **Holes over 10 s here are a failure.**
- `[T05] lifecycle=freeze` about **5 minutes after the screen goes off**. From
  then on, `[T05] saved` (IndexedDB) lines stop until the screen comes back
  on. That's expected: the WebView pauses IndexedDB, and Dexie catches up on
  resume.
- Holes in the GPS times themselves (`walk-stats.mjs` → `gapsOver30s`) mean
  the service or GPS stopped. That's the failure this test is for.

## 9. Write it down

Add a "Real walk (A15)" section to `docs/evidence/T05/README.md` with:

- the date, the route, and its planned length;
- the One UI version (Settings › About phone › Software information) and
  the Android version;
- the battery setting used (Optimised or Unrestricted) and the sleeping-apps
  state;
- points, duration, distance and error %, longest gap, and gaps over 30 s;
- the battery before, after and used;
- anything unusual, and whether a second walk with exemptions was needed.

## If the first walk fails

Capture these before changing anything:

```sh
$ADB -s <serial> shell dumpsys activity services app.offlead > docs/evidence/T05/a15-services.txt
$ADB -s <serial> logcat -d -b events | grep -i -E "am_kill|am_proc_died|offlead" > docs/evidence/T05/a15-kills.txt
$ADB -s <serial> shell dumpsys deviceidle | grep -i offlead
```

- **The track stops partway** and the notification is gone: the app was
  killed. Set battery to **Unrestricted**, add Offlead to **Never auto
  sleeping apps**, and walk again. If that fixes it, T14 must guide users
  to those settings (it's already in T14's scope).
- **The app was killed mid-walk:** open Offlead again *before* exporting.
  On launch it folds the native journal back into the walk, and the Log
  says "Recovered N points from the journal". Export after that.
- **The `[T05] journal` lines have holes over 10 s**, even though the GPS
  times are continuous: plugin calls stalled too. Report it. Checkpoint A
  then weighs a native buffer, which writes fixes inside the location
  service itself.
- **The track is jagged or long**, with distance more than 5% over: look at
  the accuracies in the file (`properties.accuracy`). The spike filters
  fixes worse than 30 m and steps under 5 m. Report the raw and filtered
  numbers.
