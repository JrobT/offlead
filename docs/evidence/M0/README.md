# M0: motion pass, shared pieces (M4)

DESIGN.md §5 rewritten for level "more" (every item M1 to M9 with its token,
stagger, exit and reduced-motion form), the spring tokens, and the shared
pieces in `src/ui/motion` and `styles/motion.css`: `ol-press`, `ol-glide`,
`ol-pop`, `ol-reveal-x`, `pop()`/`usePopOnChange`, `<Presence>`,
`usePresentItems`, and the `data-motion` / `settled()` convention for e2e.
`/dev/motion` shows each piece.

Close-ups come from a Playwright script on `/dev/motion` at 375 px (frames held
with `freezeAt`, the same as `e2e/motion-support.ts`); `*--mobile-*.png` come
from `EVIDENCE_TASK=M0 pnpm test:e2e e2e/motion.spec.ts e2e/loop-options.spec.ts`.
The places are London parks.

| File | What it shows | Fixed after looking |
| --- | --- | --- |
| `segmented-rest-time--{light,dark}.png`, `segmented-mid-glide--{light,dark}.png`, `segmented-rest-steps--{light,dark}.png` | The Time/Steps thumb at rest, 60 ms into its glide on `spring-glide` (between the two labels, both labels above it), and at rest on Steps | — |
| `chip-tick-mid-pop--{light,dark}.png`, `chip-tick-rest--{light,dark}.png` | A loop-option chip turning on: 45 ms in, the fill has changed, the tick's room is opening and the tick is still small; at rest, tick and lip in place | — |
| `press-held-secondary--{light,dark}.png`, `press-rest--{light,dark}.png` | "Shuffle" held at 0.97 beside the others at rest; then all at rest | — |
| `press-held--mobile-{light,dark}.png` | The full page with the primary button held: dropped 4px, lip gone, no scale | — |
| `presence-mid-enter--{light,dark}.png`, `presence-rest--{light,dark}.png`, `presence-mid-exit--{light,dark}.png` | The notice 110 ms into its entrance (part faded, its space opening, the line below on its way down), at rest, and 100 ms into its exit (faded, space closing, the line below sliding up) | — |
| `list-stagger-90ms--{light,dark}.png`, `list-rest--{light,dark}.png` | Four rows 90 ms into a staggered entrance (each 40 ms behind the one above: the third barely in, the fourth not yet), then at rest | — |
| `chips-selected--mobile-{light,dark}.png` | The whole kit after choosing "45 min" and turning "Hot day" on | — |
| `motion-text-130--mobile-light.png`, `motion-text-200--mobile-light.png` | The kit at 130% and 200% text with ticks on and the notice shown: no sideways scroll, ticks inside their chips | — |
| `options-open-light--mobile-light.png`, `options-lit-quiet-light--mobile-light.png`, `options-on-dark--mobile-light.png`, `options-full-sheet-light--mobile-light.png` | The real loop options panel (T39's spec) with the new ticks on the chips that are on | — |
| `options-text-130--mobile-light.png`, `options-text-200--mobile-light.png` | The same at 130% and 200% text | The first capture had a 16 px tick beside a 32 px label, far from the wrapped label: the tick is now `1em` and the label has its own box beside it |
| `reduced-settled--mobile-reduced-motion.png` | Reduced motion after the checks: same states, reached by fades only | — |
| `glide-tick-press-quarter-speed.gif` | The thumb gliding back and forth, two ticks popping in, a chip pressed and let go; recorded at a quarter of real speed (CDP `Animation.setPlaybackRate`), 10 fps, 360 px, 0.7 MB | — |
| `bundle-before.txt`, `bundle-after.txt` | First-load JS by chunk (`BUNDLE_REPORT=1`) at `aaa362e` and on this branch | — |

## Numbers

- First-load JS: **144.8 KB gzip before, 145.6 KB after** (+0.8 KB: `Chip`'s
  tick icon and pop hook, the token module). `<Presence>` and
  `usePresentItems` are not in the shell yet; measured by importing them in
  `main.tsx` for one build, they add **0.9 KB** the first time a shell screen
  uses them (146.4 KB). Motion's engine is still out of the shell.
- App CSS (not in the JS budget): 9.76 KB gzip before, 10.76 KB after (the
  spring curves and `motion.css`).

## Tests

- Unit: `src/ui/motion/motionTokens.test.ts` (CSS tokens = the springs in
  `tokens.ts`, each settles within its length and within `dur-screen`, the
  overshoots DESIGN quotes), `Presence.test.tsx` (enter, settle, exit, inert,
  re-show, stagger, grow, collapse, appear; `usePresentItems`), `pop.test.ts`,
  and `ui.test.tsx` (chip tick and pop, the reduced-motion classes).
- e2e `e2e/motion.spec.ts`: press (0.97, rows 0.985, the primary's drop, the
  release on a 250 ms `linear()`), the thumb mid-glide and settled, a chip's
  pop and a tick on and off, Presence in and out (mid-frame positions of the
  line below), a list's stagger delays, removal and addition, settling on a
  paused fake clock, 130% and 200% text, and reduced motion (no transforms,
  presence opacity only over 150 ms). Runs in mobile-light and mobile-dark;
  the reduced-motion test in mobile-reduced-motion.
- Re-run with `--workers=3`: `dev-ui` (two assertions updated for the new
  transitions), `goal`, `onboarding`, `shell`, `loop-options`, `j1-find-loop`,
  `loops-text-scale`, `pins`, `places`, `j4-walks`: all pass. The
  `a11y-audit` driver (manual, `A11Y_AUDIT=1`) on `goal-initial`,
  `goal-steps`, `walks-list`, `loops-credits-open` and `settings-default`:
  no axe violations and no low contrast in any of the 10 settings.
- `CI=1` with 18 busy loops on 18 cores: `motion` + `dev-ui`, three runs,
  36/36 each.

Not checked here: the A15 (no device in this phase; the M builders' A15 look
covers it).
