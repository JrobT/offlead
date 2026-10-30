# T37: Send a loop with no server

The loop's line goes in the link's fragment (`https://<site>/#/loop=<payload>`). Browsers never send a
fragment to a server, so the Worker, Cloudflare and our counters never see it. Opening the link shows the
loop on the map, ready to start, and asks the Worker for nothing. London fixtures only (Clapham Common).

## How it works

- **Encoding** (`apps/web/src/features/share/loopLink.ts`): the line is simplified (Douglas-Peucker, 4 m
  tolerance, widened until it has at most 100 points), then written as bytes (version, length in 10 m, green
  %, name, then the first point and each step as zigzag varints in 0.00005 degrees, about 5 m) and base64url.
  The three London fixture loops (3 km, 241 points each) become 32 to 38 points and **135 to 142
  characters**. A 100-point street-like loop is under 450 characters (unit test).
- **Sending** (`SendLoop.tsx`, `sendLoopLink.ts`): a "Send this loop" button under the loop cards opens a
  dialog with one line of copy ("This link shows where the loop goes and starts, so send it to people you
  trust."). Only "Send link" builds the link and hands it to the share sheet (Web Share in a browser,
  `@capacitor/share` in the Android app), else the clipboard, else a field to copy by hand.
- **Opening** (`sharedLoopBoot.ts`, `SharedLoopGate.tsx`, `SharedLoopScreen.tsx`): `main.tsx` imports the boot
  module first. It decodes `location.hash` and replaces the address with the path and query only, before the
  router or anything else reads it. A link pasted while the app is open (`hashchange`) goes the same way.
  The loop then travels in router state (history state on the phone) to `/walk/shared`. A reload keeps it.
  Start saves the loop to Dexie like the loops screen does, then goes to the walking screen as usual.
- **Defensive decoding**: oversized payloads are refused before decoding (1,200 character cap), points are
  capped, every varint is bounded, coordinates and lengths are range-checked, names are limited to 40 bytes
  of text with no control characters, and the sender's distance is believed only when it agrees with the line.
  Every failure is a reason, never a throw, and shows a calm "That link didn't open" screen.

## Privacy

- Nothing in the fragment is logged: no `console` call anywhere on the path (unit test), no counter or event
  for sending or opening a link (the telemetry list is unchanged), no request carries it (e2e records every
  request and checks for the payload and for Worker hosts).
- The fragment is removed from the address at once (unit test and e2e check `location.href`, `location.hash`
  and that no history entry was added).
- The privacy line comes before anything is sent. The receiving screen says "Our server never saw this loop:
  it came in the link."
- The opened loop's dog pins come from the same cached archive the loops screen uses (a map tile request, no
  Worker, nothing from the link).

## Evidence

| File                                                                 | Shows                                                                                              | Fixed after looking                                                                                                                                     |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `send-1-button--mobile-light.png`                                    | "Send this loop" under the cards, above Shuffle and Start, at 375 px, light                        | Nothing; the quiet button keeps the footer as it was                                                                                                    |
| `send-2-privacy-line--mobile-light.png`                              | The dialog with the privacy line, "Send link" and "Not now"                                        | First built as a panel inside the sheet: at 100% text it ended up under the footer, and at 130% and 200% "Send link" was off screen. Now a dialog       |
| `send-text-130--mobile-light.png`, `send-text-200--mobile-light.png` | The dialog at 130% and 200% text                                                                   | Whole on screen, buttons stack; checked by the e2e (inside the viewport, no sideways scroll)                                                            |
| `send-dark--mobile-light.png`                                        | The dialog in dark mode                                                                            | Dark surface and primary button as the tokens say; the dim is caught mid-fade                                                                           |
| `open-1-loop--mobile-light.png`                                      | A friend's loop opened: line on the map, name, distance, time, green, hint, privacy line, Start    | Reworded the hint to "head there first" after seeing that a friend may be far from the start                     |
| `open-text-130--mobile-light.png`                                    | The opened loop at 130% text                                                                       | Nothing cut; Start and Not now side by side                                                                                                             |
| `open-text-200--mobile-light.png`                                    | The opened loop at 200% text                                                                       | Buttons are pinned under the text and the text scrolls (it has a tab stop and a name); first version scrolled the buttons away                          |
| `open-dark--mobile-light.png`                                        | The opened loop in dark mode                                                                       | Contrast fine (route pink, start dot green)                                                                                                             |
| `open-bad-unreadable-cut-short--mobile-light.png`, `open-bad-unreadable-nonsense--mobile-light.png`, `open-bad-too-big-oversized--mobile-light.png` | The three bad links: calm message, one way on ("Plan a loop") | The wording differs by reason                                                                                                                           |
| `open-bad-dark--mobile-light.png`                                    | A bad link in dark mode                                                                            | Nothing                                                                                                                                                 |

(The `--mobile-light` suffix is the Playwright project; the dark shots are taken in that project with a dark
colour scheme, so the file names say light.)

## Checks run

- `pnpm lint && pnpm format:check && pnpm typecheck && pnpm test`: all green (web 1,113 tests).
- `e2e/t37-loop-link.spec.ts` on mobile-light, `--workers=3`: 17 passed. Also `j1-find-loop`,
  `loops-text-scale`, `shell` and `smoke` (which touch the loops screen): 46 passed, 22 skipped by project.
- Shell bundle budget (`src/perf`) passes: the new screen is its own 2.2 KB gzip chunk, and the gate
  and boot module are small.
