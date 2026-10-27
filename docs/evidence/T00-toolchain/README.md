# T00 · Toolchain and evidence workflow check (2026-10-27)

| File | Shows |
| --- | --- |
| `a15-like-home.png` | `A15_like_API35` emulator (Android 15, 1080×2400, 4 GB RAM), booted headless in ~10 s; captured with `adb exec-out screencap -p` |
| `a15-like-home.gif` | 5 s `adb shell screenrecord` clip, converted with ffmpeg (10 fps, 360 px wide) |
| `a15-like-home.mp4` | Raw recording (local only; git-ignored) |

Verified installed: pnpm 12.15.0 (corepack), OpenJDK 21.0.13, ffmpeg 9.0.2,
osmium 1.19.1, tippecanoe 2.79.0, pmtiles, Android SDK Platform 36 +
build-tools 36.0.0, and the `A15_like_API35` + `Medium_Phone_API_37.0` AVDs.
