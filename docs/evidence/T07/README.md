# T07: App shell, navigation and local database

Run: `EVIDENCE_TASK=T07 PORT=5174 pnpm test:e2e` gave **144 passed of 144**
(`playwright test --list` also says 144: 36 tests x 4 projects).
Screenshots are named `<name>--<project>.png`, where the project is
`mobile-light`, `mobile-dark`, `mobile-reduced-motion` or `desktop-light`.

## Web screenshots

| File | What it shows | What I fixed after reviewing it |
| --- | --- | --- |
| `walk--*.png` | Walk (home): Settings gear, the "Teemo" placeholder slot (120 px) with a 1 px `border-subtle` outline, the DESIGN.md greeting, the tab bar with Walk active. | Round 2: the slot barely read in light (`surface` on `bg`); it now has the outline. |
| `walks--*.png`, `stats--*.png` | The Walks and Stats empty states (Teemo slot, subtitle, body line, "Find a walk"), with the matching tab active. Dark is genuinely dark. On `desktop-light` the column is capped at 560 px. | Nothing. |
| `settings--*.png` | Settings: Back control, h1, Theme control (Auto / Light / Dark). No tab bar here by design. | Round 2: "System" renamed "Auto" (see the 200% row). |
| `settings-forced-dark--*.png`, `settings-forced-light--*.png`, `stats-forced-*--*.png` | The theme forced opposite to the system's, on Settings and (after a reload) on Stats. | Round 1: capture waits for the 200 ms thumb slide. |
| `tabbar-walk-active--*.png`, `tabbar-walks-active--*.png`, `tabbar-stats-active--*.png` | Close-ups: filled icon and `primary` label on a `primary-soft` pill for the active tab; regular icon and `text-muted` for the others. | Round 1: the bar's shadow became a 1 px `border-subtle` line. |
| `tabbar-keyboard-focus--*.png` | Keyboard focus on Walks: 2 px `accent` ring, 2 px offset, on the pill. | Nothing. |
| `walk-200pct--*.png`, `walks-200pct--*.png`, `stats-200pct--*.png` | Root font size at 200%. The pill now has a rem gap between icon and label and at least 4 px of padding above and below, so the label no longer touches its edge. The test measures this. | Round 2: the bar's pill padding and gap are in rem. |
| `settings-200pct--*.png` | The Theme control at 200%: every label has room inside its segment and the selected one inside the thumb (measured by the test). | Round 2: segments have a rem height and padding, labels wrap and centre, and "System" became "Auto" because a 99 px word can't fit a third of a 343 px track at that size; the first try broke it as "Syste/m". |
| `dev-index--*.png`, `dev-ui--*.png`, `record-spike-recording--*.png` | `/dev` lists `/dev/record` and `/dev/ui`; the gallery and the spike still load. | Nothing. |

## Android (emulator `A15_like_API35`, cold boot with `-no-snapshot`, debug APK)

Package `app.offlead`, launch activity `app.offlead.MainActivity` (from
`aapt dump badging`). The emulator's WebView is 124 (older than 140), so this
exercises the path where `env(safe-area-inset-*)` is 0. All captures come from
one install-and-check session; I looked at each one.

| File | What it shows |
| --- | --- |
| `android/light-walk.png`, `light-stats.png`, `light-back-to-walk.png`, `light-settings.png` | Light device: the page draws edge-to-edge. The status bar and gesture area show the app's own white, the status icons and the gesture pill are dark, the tab bar's background runs under the gesture area, and the gear sits below the clock (inset added as padding). |
| `android/dark-walk.png`, `dark-stats.png`, `dark-settings.png` | Dark device, theme on Auto: the app follows the device live (`cmd uimode night yes`), the bars take the dark `bg` and the icons turn light. |
| `android/forced-dark-on-light-settings.png`, `-walk.png`, `-stats.png` | Light device, Dark forced in Settings: the page and bars are dark and the icons light, although the device is light. |
| `android/forced-light-on-dark-settings.png`, `-walk.png`, `-stats.png` | Dark device, Light forced: the page and bars are light and the icons dark. |
| `android/back-from-stats-to-walk.png` | Back from Stats goes to Walk. |
| `android/back-at-root-minimizes.png` | Back on Walk sends the app to the background: the launcher is on top. The app's process id was the same before and after (3704), so it was not closed. |
| `android/relaunch-resumes-walk.png` | Relaunching: `am start -W` reported `LaunchState: HOT` (38 ms), the same process, and Walk is on screen. |
| `android/back-minimize-resume.gif` | 10 fps, 360 px wide, 24 s: Walk, Stats, back, back at root (minimize), relaunch. |

What I found and fixed in this pass:

- The first build showed an action bar titled "Offlead" over the app. Calling
  `EdgeToEdge.enable` before `super.onCreate` made AppCompat build the window
  with the launch theme. It now runs after `super.onCreate`.
- The earlier grey strips were Capacitor padding the decor view (this WebView
  is older than 140). Inset handling is now ours, the same on every WebView.

## Checks that are not screenshots

- **No flash.** `shell.spec.ts` blocks `main.tsx` and reloads: the saved theme
  is on `<html>` anyway, so only the inline script in `index.html` set it.
- **Persistence.** The test reads the `settings` row straight out of
  IndexedDB, keeps the same `installId` across reloads, and clears the
  localStorage mirror to prove Dexie is the source of truth. The forced theme
  also lands in both `theme-color` metas.
- **Failed loads.** `settings.test.tsx`: a Dexie that throws gives status
  `error` with in-memory defaults (stable `installId`), logs only the error
  name, and the next `initSettings()` retries and recovers. A failed save
  still applies the theme.
- **Two connections.** Two `OffleadDB` instances starting together create one
  row and one `installId`.
- **Back button.** `back.test.tsx` checks `minimizeApp` is used and
  `exitApp` never is. `shell.spec.ts` checks tab switches replace history
  (history length unchanged), Settings pushes, and focus lands on the new h1.
- **Dev pages out of production.** `production-build.test.ts` builds the app
  for real and greps every emitted file for dev-page text; a second build with
  `VITE_DEV_PAGES=true` proves the markers would be found. It caught a leak on
  its first run (the dev copy was in `strings.ts`; it moved to
  `src/app/dev/devStrings.ts`).
- **axe** (wcag2a to wcag22aa): clean on Walk, Walks, Stats, Settings,
  not-found and `/dev`, and on every screen in the forced opposite theme.
- **Bundle:** shell chunk 141.3 KB gzip (budget 150 KB). Dexie (31.4 KB gzip)
  is a separate chunk imported right after first render; total JS is about
  173 KB.
