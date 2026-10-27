# Checkpoint B · emulator walkthrough (2026-10-27)

Debug APK built from `main` with `VITE_DEV_PAGES=true`, driven over the
WebView's DevTools protocol (raw CDP with Node's WebSocket; Playwright can't
attach to an Android WebView).

| File | Shows | Review notes |
| --- | --- | --- |
| `01-walk.png`, `02-settings.png`, `03-dev-index.png`, `04-ui-kit.png`, `05-map.png`, `06-share.png` | Walk, then Settings, then the Developer pages list (map, record, share, ui), then each page | **Partly spoiled.** A "Pixel Launcher isn't responding" system dialog (the emulator's launcher hanging after a `-no-snapshot` cold boot) covers the later shots. Navigation itself worked, and the map rendered with its route. **Not counted as checkpoint evidence;** the founder's A15 run replaces it. |

**Map idle frame rate on the emulator:** 60.3 fps, p90 frame 16.7 ms. This
is software GL, so it isn't representative of the A15.
