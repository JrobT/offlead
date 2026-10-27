# Device rig (Checkpoint C)

Lets the Samsung A15 run the real app against a Worker and GraphHopper on this
Mac, with no hosting. Slot 6 ports: Worker 8793 (inspector 9293), GraphHopper
8995 and 8997.

## Checkpoint C, one command

1. Phone: Auto Blocker off (Settings, Security and privacy, Auto Blocker, or
   "Block commands via USB cable"), USB debugging on, plugged in, authorised.
   Auto Blocker can switch itself back on after about 30 minutes.
2. `scripts/device-rig.sh`

It builds the graph from `pipeline/out/device-rig.env` (git-ignored,
`RIG_EXTRACT_URL=...`) the first time, starts GraphHopper and the Worker, runs
`adb reverse tcp:8793 tcp:8793`, builds the debug APK (`VITE_API_BASE=http://localhost:8793`,
`VITE_DEV_PAGES=true`), installs it with `adb install -r` and launches it.
Reuse is automatic: later runs skip the graph.

- `scripts/device-rig.sh --stop` stops everything by port and removes the reverse.
- `--graph-only` builds the graph and exits. `--no-apk` skips the APK.
- `--extract <geofabrik path>` overrides the env file (London was used here).
- `--serial <id>` or `ANDROID_SERIAL` when more than one device is attached
  (the script refuses to guess).
- Logs are in `pipeline/out/rig/` (main checkout, git-ignored). Nothing prints
  the region or the device serial.

## What the founder-area graph is

The extract is the smallest Geofabrik one containing the points in
`starts-home.json`, picked from Geofabrik's `index-v1.json` polygons. Graph,
areas and extract are named by a hash under `pipeline/out/tools/`.

## Why the app can reach the Worker

- Capacitor 8 serves the app from `https://localhost`; the WebView really sends
  `Origin: https://localhost` (read with CDP: `location.origin`), already in the
  Worker's `ALLOWED_ORIGINS`.
- The page is https and the Worker is plain http at `localhost`. Android blocks
  cleartext by default, so debug builds only get
  `apps/web/android/app/src/debug/` (a manifest overlay plus a network security
  config allowing cleartext to `localhost` and `127.0.0.1`). Release builds do
  not include that source set and keep the default. The `capacitor.config.ts` is unchanged.

## Evidence (London only)

| File | Shows |
| --- | --- |
| `transcript.txt` | The rig run on a cold-booted A15_like_API35, then `/health` and `POST /loops` fetched from inside the app's WebView over the reverse (200, 3 candidates). |
| `cdp.mjs` | The raw-CDP script that produced the JSON. |
| `emulator-app.png` | The app running in that session. |
| `lessons.md` | What this task taught. |
