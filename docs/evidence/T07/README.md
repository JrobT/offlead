# T07: App shell, navigation and local database

Run: `EVIDENCE_TASK=T07 PORT=5174 pnpm test:e2e` gave **140 passed of 140**
(`playwright test --list` also says 140: 35 tests x 4 projects).
Screenshots are named `<name>--<project>.png`, where the project is
`mobile-light`, `mobile-dark`, `mobile-reduced-motion` or `desktop-light`.

## Web screenshots

| File | What it shows | What I fixed after reviewing it |
| --- | --- | --- |
| `walk--*.png` | Walk (home): Settings gear top right, the "Teemo" placeholder slot (120 px), the DESIGN.md greeting, the tab bar with Walk active. | Nothing. |
| `walks--*.png` | Walks tab: empty state with Teemo slot, subtitle "Your walks will live here.", body line, "Find a walk" button, Walks active. Dark is genuinely dark (`#0C1410`, mint pill). | Nothing. |
| `stats--*.png` | Stats tab empty state, Stats active. On `desktop-light` the column is capped at 560 px and the bar centres its items. | Nothing. |
| `settings--*.png` | Settings: Back control, h1, Theme segmented control (System / Light / Dark). No tab bar here by design. | Nothing. |
| `settings-forced-dark--*.png`, `settings-forced-light--*.png` | Settings after forcing the theme opposite to the system's (dark on a light system, light on a dark one). | The first capture caught the segmented thumb mid-slide (it sat on "Light" while "Dark" was selected). The test now waits for the 200 ms slide before capturing. |
| `stats-forced-dark--*.png`, `stats-forced-light--*.png` | The override still applies on another screen after a reload. | Nothing. |
| `tabbar-walk-active--*.png`, `tabbar-walks-active--*.png`, `tabbar-stats-active--*.png` | Close-ups of the bar: filled icon, `primary` label on a `primary-soft` pill for the active tab; regular icon and `text-muted` for the others. Light and dark. | Replaced the `sheet` shadow I first gave the bar (DESIGN.md: "nothing else gets a shadow") with a 1 px `border-subtle` top line. |
| `tabbar-keyboard-focus--*.png` | Keyboard focus on Walks: 2 px `accent` ring, 2 px offset, drawn on the pill. | Nothing. |
| `walk-200pct--*.png`, `walks-200pct--*.png`, `stats-200pct--*.png`, `settings-200pct--*.png` | Root font size at 200%: no horizontal overflow, text wraps, the bar grows and every item stays at least 48 px tall and on screen. | At 200% the active pill touched the bottom edge of the screen because the bar had no vertical padding. The bar is now `min-h 64 px` with 8 px vertical padding (still 64 px at 100%). |
| `dev-index--*.png` | `/dev`: lists `/dev/record` and `/dev/ui`, found from `src/dev/*.tsx`. | Nothing. |
| `dev-ui--*.png`, `record-spike-recording--*.png` | The T6 gallery at `/dev/ui` and the T5 recording spike at `/dev/record` still load and work (the T5 and T6 e2e specs now use these URLs). | Nothing. |

## Android (emulator `A15_like_API35`, cold boot with `-no-snapshot`, debug APK)

Package `app.offlead`, launch activity `app.offlead.MainActivity` (from
`aapt dump badging`). Install, launch and all checks happened in one emulator
session.

| File | What it shows |
| --- | --- |
| `android/walk.png` | Fresh launch: the app opens on Walk (not the old recording spike), under the status bar and above the gesture bar. |
| `android/stats.png` | After tapping Stats. |
| `android/back-to-walk.png` | After the back button from Stats: Walk again. |
| `android/settings.png` | Settings opened from the gear. |
| `android/settings-back-to-walk.png` | Back from Settings: Walk. |
| `android/back-at-root-exits.png` | Back on Walk (the root tab): the app exits to the launcher (`dumpsys` confirmed the launcher was resumed). |
| `android/nav-and-back.gif` | 10 fps, 360 px wide, 25 s: Walk, Stats, back, Settings. |

Nothing needed fixing on the device; the safe-area insets looked right
(Capacitor 8 applies them as margins, so `env(safe-area-inset-*)` is 0 inside
the WebView).

## Checks that are not screenshots

- **No flash.** `shell.spec.ts` blocks `main.tsx` and reloads: the saved theme
  is on `<html>` anyway, so only the inline script in `index.html` set it. It
  also checks that "system" leaves no attribute.
- **Persistence.** The test reads the `settings` row straight out of
  IndexedDB (defaults, then `theme`), keeps the same `installId` across
  reloads, and clears the localStorage mirror to prove Dexie is the source of
  truth.
- **axe** (wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa): clean on Walk,
  Walks, Stats, Settings, not-found and `/dev`, and again on every screen with
  the opposite theme forced.
- **Production build:** `dist/` has no dev-page chunks, and a `vite preview`
  check showed `/dev`, `/dev/ui` and `/dev/record` all render the not-found
  screen.
- **Bundle:** the shell chunk is 140.8 KB gzip (budget 150 KB). Dexie (31.4 KB
  gzip) is a separate chunk imported right after the first render, so the whole
  JS payload is about 172 KB; see the deviations in the report.
