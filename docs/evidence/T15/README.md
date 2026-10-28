# T15: walk summary and favourites

London fixtures only (core `syntheticWalk` on a synthetic Clapham loop). Screenshots are from
`EVIDENCE_TASK=T15 PORT=5178 pnpm exec playwright test j3-summary` (run in `apps/web`).

| What | Files |
| --- | --- |
| Light / dark summary (confetti caught mid-air) | `summary--mobile-light.jpg`, `summary--mobile-dark.jpg`, `summary--desktop-light.jpg` |
| 375 px wide | `summary-375--mobile-*.jpg` |
| 130% text | `summary-130--*.jpg` |
| Reduced motion (static values, no confetti) | `summary-reduced-motion--mobile-reduced-motion.jpg` |
| "Save anyway?" for a 3-minute walk | `save-anyway--*.jpg` |

## Green share and parks without map data

The client has no park or green polygons yet (pipeline T22/T23). `finishWalk` therefore takes them
from the walked loop (`db.loops`, stored by the loops screen's `useLoops`), only when the walk
followed it: at least 60% of the cleaned track within 40 m of the loop line.

- `greenShare` is the loop's own ratio (unchanged by partial progress). Not followed, or no loop:
  0, which the summary shows as "–" (not measured), never "0%".
- `parksPassed` are the loop's parks in order, scaled by progress (walked / loop distance); from
  90% progress the whole list counts.
- `newParks` are passed parks missing from `parksSeen`, so each park is new exactly once.
- When polygons arrive, swap `measuresFromLoop` for `summariseWalk({ greenAreas, parks })`.

## Tests

Vitest: `finishWalk.test.ts` (draft to finished, idempotent, parksSeen once, scaling, free walk),
`favourites.test.ts`, `SummaryScreen.test.tsx` (values, "Save anyway?", Done). Playwright
`j3-summary.spec.ts`: count-up on the fake clock, confetti once or never, axe at 100% and 130%,
375 px, save, "Save anyway?"; passes under CPU load with `CI=1`.
