# M789: lists (M7), the bin line (M8), loading to content (M9)

DESIGN.md §5 ("Lists", "Walking", "Loading to content") built on M0's pieces. Frames were
captured by `EVIDENCE_TASK=M789 pnpm test:e2e e2e/m789-motion.spec.ts e2e/bin.spec.ts`: animations
are held at a chosen moment (see `lessons.md`), not caught by timing. London fixtures only.

## What moves

- **Walks history** (`WalksScreen`): favourites, month headers and walk rows fade in and rise 8 px
  on `spring-enter`, 40 ms apart (the first 6), on the first batch only (rows that scroll into the
  windowed list arrive at rest). A walk deleted on its detail screen is drawn once in the list it
  returns to and collapses away (fade over `dur-quick`, its space closing); the header counts
  only the walks that stay.
- **My places** (`PlacesSection`): the same rows (`usePresentItems`); a place added later opens its
  space and rises in; a deleted one collapses; the count and "No places yet." come and go.
- **Stats** (`StatsScreen`): tiles, averages and the two ranked lists rise in, staggered, first
  batch only (CSS `ol-rise-in` through `RiseItem`: a tile is a `dl` group, so no wrapper).
- **Bin line** (`routeLayer`, `connectorMotion`, `WalkMap drawConnector`, `ActiveWalk`): draws from
  the walker towards the bin over 600 ms on `ease-in-out`, follows the walker once drawn, fades out
  over `dur-quick` on "Hide bin" and leaves nothing in the source. The loops screen's connector
  (a loop that starts away) is unchanged.
- **Loading to content** (`ui/Handover`): walks history, walk detail and stats. The loading line
  fades out (`Presence`, floating over the content's place) while the content fades in out of a 4 px
  blur over `dur-base`. Nothing is left under a filter at rest.
- **Reduced motion**: opacity only over 150 ms, no stagger, no rise, no blur; the bin line fades in
  whole and out.

## Files

| File | What it shows | Fixed after looking |
| --- | --- | --- |
| `walks-handover-mid--mobile-{light,dark}.png` | Walks 100 ms in: the content part out of its blur, row 1 rising, row 2 further back, the rest waiting | — |
| `walks-rest--mobile-{light,dark}.png` | The same list at rest: month headers, counts, no filter left | — |
| `walk-delete-mid-collapse--mobile-{light,dark}.png` | The list after deleting the 21 Oct walk, 70 ms into its exit: a faint, shrinking gap between rows; header says "3 walks" | The first capture held the loading line's exit too (it overlapped "October 2026"), and the frame was 100 ms into the handover so little showed: the hold now takes only the leaving row, after the rest has played |
| `walk-delete-rest--mobile-{light,dark}.png` | After it: 5 rows, headers right | — |
| `detail-handover-mid--mobile-{light,dark}.png` | Walk detail 100 ms into its handover | — |
| `stats-handover-mid--mobile-light.png` | Stats 100 ms in: the first tiles up, "Distance" still arriving, blur on all | — |
| `place-delete-mid-collapse--mobile-{light,dark}.png` | My places after deleting "Gate sticks": 70 ms into its exit | — |
| `walks-reduced-mid--mobile-reduced-motion.png` | Reduced motion half way through its 150 ms fade: all rows together, no blur | — |
| `bin-line-drawing--mobile-light.png`, `bin-line-drawn--mobile-light.png` | The bin line at 300 ms (about three quarters of the way to the bin, by the ease) and at rest | — |
| `bin-line-fading--mobile-light.png` | 100 ms into the fade-out: the line at half strength | The first capture showed full strength: MapLibre's own 300 ms paint transition was running behind the frames. The connector layer now has `line-opacity-transition: 0` |
| `walks-text-{130,200}--*`, `detail-text-{130,200}--*`, `places-text-{130,200}--*` | The three screens at 130% and 200% text, light and dark: no sideways scroll, rows whole | — |
| `bundle-before.txt`, `bundle-after.txt` | First-load JS by chunk (before = M0's final) | — |

## Numbers

- First-load JS: **145.6 KB gzip before, 145.7 KB after** (limit 150). All new code is in the lazy
  screen chunks (`WalksScreen` 3.3, `WalkDetail` 2.2, `StatsScreen` 4.9, `SettingsScreen` 6.4 KB
  gzip, which now include `Presence`) and `WalkMap`. App CSS gains the 60 lines of `list-motion.css`.
- The bin line writes one two-point `setData` and one `line-opacity` per frame for 600 ms, once,
  when "Bin" is pressed (and one `setData` per fix afterwards, as before). Not measured on the A15
  (no device in this phase).

## Tests

- Unit (`pnpm test`, all pass): `connectorMotion.test.ts` (partial lines, draw, follow, fade out,
  redraw while fading, reduced motion, style swap, dispose, no-motion connector),
  `motionLists.test.tsx` (`Handover`, `RiseItem`, the deleted-walk hint, the list after a delete),
  and a places test (an added place opens, the ones there do not).
- e2e `m789-motion.spec.ts` (light and dark; reduced motion in its own project): walks handover and
  stagger, a walk deleted (row leaving, data gone, header count), detail handover, stats handover and
  tiles, a place deleted, 130%/200% text, reduced motion. `bin.spec.ts`: the line draws, is still
  drawing at 300 ms, settles, fades out; and the reduced-motion version.
- Re-run with `--workers=3`: `j4-walks`, `j4-stats`, `j4-settings`, `places`, `bin`, `j2-walking`,
  `d67-walking`, `gpx`, `delete-notice`, `shell`, `motion`, `m789-motion`: all pass.
- `CI=1` with 12 busy loops on 18 cores: `m789-motion` + `j4-walks` 3 runs each (36/36), the two bin
  line tests 6 runs each (12/12) after the `pauseAt` margin fix.
