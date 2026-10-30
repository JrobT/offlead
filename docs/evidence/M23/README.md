# M23: motion pass, dialogs and panels (M2), notices and lines (M3)

DESIGN.md §5 ("Dialogs and panels", "Notices and lines") built, in CSS and
`<Presence>` only: no new dependency, no animation engine in the first load.

- **M2.** The four react-aria dialogs (place, end walk, delete walk, send loop):
  `ol-scrim` / `ol-dialog` (`styles/overlays.css`) on react-aria's
  `data-entering` / `data-exiting`. The scrim fades its colour (not opacity: the
  panel is inside it) over `dur-base`; the panel fades and scales from 0.96 on
  `spring-enter`; the exit is panel to 0.98 and faded, scrim clear, over
  `dur-quick` on `ease-away`, with pointer events off. The loop options and the
  credits panels are `<GrowPanel>`: `transform-origin` at their button, from 0.9
  and faded on `spring-enter`; out to 0.95 over `dur-quick`; kept mounted until
  the exit has played, `inert` while it leaves.
- **M3.** `<Presence>` on the walking notices (`NoticeSlot`: GPS weak, location
  lost, screen-on, battery saver, the sleeping-apps tip), the Bin result, and the
  loop card's lines (open access, options not applied, water, livestock, "starts
  X away") and the sheet's mapped rule line. Spacing sits inside each item, so
  no `gap` is left behind when one unmounts.

Frames come from `e2e/m23-dialogs-notices.spec.ts` and `e2e/bin.spec.ts` with
`EVIDENCE_TASK=M23`, held mid-animation by `e2e/hold-support.ts` (the page pauses
each animation as it starts). Dark frames switch the scheme with the animation
held, so the colours of a few buttons are mid-transition in them: they show the
panel, not the buttons. The place is Clapham Common, London.

| File | What it shows | Fixed after looking |
| --- | --- | --- |
| `options-mid-grow-{light,dark}--mobile-light.png`, `options-rest-*` | Loop options panel 70 ms in (faded, partly scaled, growing from the button), and at rest | Origin was guessed; now asserted at 80 px, -32 px from the panel's corner |
| `options-mid-exit-*` | 90 ms into the exit: shrinking and fading, focus back on the button | — |
| `credits-mid-grow-*` | Credits panel below its "i" button, 70 ms in | — |
| `dialog-mid-enter-*`, `dialog-rest-*`, `dialog-mid-exit-*` | Send-loop dialog: scrim colour part-way, panel faded and scaled; at rest; leaving | The first assertion read the scrim before the browser had started its animation (alpha 0): `held()` waits for the frame |
| `card-line-mid-enter-*` | The livestock line's space is there while its text is still faded in: the sheet is as tall as it will be | — |
| `walking-notices-rest-*`, `walking-notices-mid-exit-*` | "GPS is weak" above the screen-on notice; 100 ms into the weak notice leaving, the screen-on notice half way up into its space | — |
| `bin-mid-enter--mobile-light.png`, `bin-mid-exit--mobile-light.png`, `bin-found--mobile-light.png` | The Bin result entering, leaving (space closing under it), and at rest | — |

## Checks

- Gate: `pnpm lint && pnpm format:check && pnpm typecheck && pnpm test` pass
  (web 1269 tests). First-load JS 145.6 KB gzip before and after (main at 61a7576:
  145.6 KB; the shell chunk grew 0.1 KB).
- e2e, mobile-light, `--workers=3`: places, bin, loop-options, t37-loop-link,
  access-land, pins, j2-walking, d67-walking, j4-walks, j4-settings,
  loops-text-scale, j1-find-loop, delete-notice, and the new m23 spec pass;
  m23 and bin also pass under `CI=1` with three busy processes on the CPU.
- Reduced motion (`emulateMedia`, in the m23 spec): the options panel and the
  dialog do not scale and only fade (opacity under 1 mid-way, scale 1).
- 130% and 200% text: the loops-text-scale, t37, places and bin specs at those sizes pass.
