# Checkpoint A · debug APK smoke test (2026-10-27)

| File | Shows | Review notes |
| --- | --- | --- |
| `app-launch-emulator.png` | `app-debug.apk` (built from `main` @ `ca170df`) running on `A15_like_API35`: the recording spike screen, with location and notifications granted | First two attempts were invalid: the first screenshot showed the home screen, the second found the app missing. Booting with `-no-snapshot-save` restored a snapshot that dropped the earlier install, and I'd guessed the activity name. Fixed by cold-booting with `-no-snapshot` and installing, launching and checking in one session. The launch took 1,559 ms, and `topResumedActivity` was `app.offlead/.MainActivity`. No crashes. |

**Findings carried forward:**
- **Must fix before any release build (T14):** the debug spike logs GPS points to logcat (`Capacitor/Console`).
- **T7:** Capacitor logs "Error injecting safe area CSS" at startup; check it once the real shell exists.
- Battery optimisation is on by default. The real-walk checklist tests with the defaults first.
