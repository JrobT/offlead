# T39: routing modes (loop options) and livestock caution

Four loop options on the loops screen (well-lit, paved where possible, hot day,
fewer likely meeting points) and a livestock notice on loops that cross
farmland or pasture. The server still gets only the ~500 m square and the
distance bucket (decision 67), plus up to four option flags.

## Summary

| Question | Answer |
| --- | --- |
| Does it fit the free machine? | **Yes, all four modes and livestock.** Serving the UK: 1,231 MB of heap after a full collection (main: 1,214 MB, +16 MB), at most 1,585 MB in use under 8 and 12 round trips at once with every option on (main: 1,567 MB); the 6 GB pre-touched heap and 6.5 GB resident are unchanged. Import at `-Xmx8g`: at most 6.4 GB of heap in use (main 6.0 GB, same run conditions), 7.9 GB resident, no full collection. The build's largest step is still water (11.6 to 12.7 GB resident), inside the 14g build limit, so `update.sh` can still build beside the live server. No mode needs dropping. |
| Graph size | 1.2 GB on disk (1.1 GB before); the `edges` file +16.8 MB (one more byte per edge for 8 new bits: surface 4, lit 2, livestock 1, meet 1). |
| Latency | A UK round trip 2 to 10 ms once warm, 8 or 12 at once 4 to 21 ms in all, with or without every option (main: 4 to 17 ms and 6 to 35 ms). |
| `lit=yes` coverage | Inner London 55% of walkable length, outer boroughs 22% to 31%; 41% to 77% untagged, 2% to 8% `lit=no` (`lit-coverage-london.csv`). So untagged is never treated as unlit, and the copy says "mapped as lit". |
| Do the options work? | 8 London places x 5 seeds, 3 km (`options-london-quality.csv`): well-lit 21% to 29% lit and 28% to 10% mapped unlit; paved 26% to 16% unpaved; fewer meeting points 5.1% to 1.7% near a dog park, playground or school; hot day green 70.3% to 71.4% in GraphHopper, so the app also weighs green 1.5x and water stops when it picks. |
| Privacy | GraphHopper logged no coordinates after a rejected and a normal request with the production config; the negative control (loggers at INFO) logged the rejected point (`measurements.txt`). The request body is the square, the bucket, the request id and `modes` only (e2e). |

## Files

| File | What it shows | Fixed after reviewing it |
| --- | --- | --- |
| `measurements.txt` | Both GB builds (main and T39) and both servers, measured the same way: per-step peak resident and heap after collections, the import log, graph sizes, serving heap and latency, the GH-WIRE checks and the negative control, the hot-day variants. | The first build stopped at once: `JAVA_TOOL_OPTIONS` broke `require_java` (lessons). The main server's "11 log lines" counter matched GraphHopper's start-up route list, not requests; the T39 runs count the request loggers only (0). The T39 latency bench ran with hot at x 1.6; it is now x 2.5 (latency unchanged in the variant runs). |
| `options-london-quality.csv` | Per place, seed and option: km, and the share of length lit, unlit, near a meeting point, unpaved, green, on paths, in farmland. Public London places only. | Hot day at x 1.6, 2.5 and 4 moved green by under 1.5 points, so the phone's ranking now counts green 1.5x on a hot day. |
| `lit-coverage-london.csv`, `lit-coverage.py`, `lit-areas.json` | `lit=*` by length for paths and roads in four London samples (inner; south-west, east and north suburbs), from the GB extract. | — |
| `options-open-light--mobile-light.png` | The options panel open from its map button, nothing on, the livestock notice on the first card. | The chips first sat in the sheet's body: at 130% the half sheet scrolled and on a 360 px phone the pins vanished (lessons). They moved to a map control beside Back. |
| `options-lit-quiet-light--mobile-light.png` | Well-lit and fewer likely meeting points on; the button's badge says 2. | — |
| `options-full-sheet-light--mobile-light.png` | The full sheet: what each option on does and can't promise; the hot-day water line ("No mapped drinking water on this loop. Bring some."). | The keyboard focus ring on the handle crossed the shot: blurred before capture. |
| `options-on-dark--mobile-light.png` | Dark theme, three options on, panel open. | The badge grew with the text size and covered the icon at 200%: fixed in px. |
| `options-text-130--mobile-light.png`, `options-text-200--mobile-light.png` | 130% and 200% text at 375 px: the chips wrap inside the panel, nothing runs off the screen. | "Fewer likely meeting points" spilled out of its 40 px chip at 200%: chips grow (`h-auto!`). |
| `loops-130-half--mobile-light.png`, `loops-200-half--mobile-light.png`, `pins-light--mobile-light.png` | The existing text-size and pins specs with the new control: the card is whole, the loop framed, the pins drawn. | — |

## Checks run

- `pnpm lint && pnpm format:check && pnpm typecheck && pnpm test` (core 461, pipeline 193,
  web 1,093, worker 524).
- e2e, `--workers=3`: `loop-options.spec.ts` (new: flags in the body, remembered, livestock,
  water, help lines, dark, axe on the panel, 130% and 200%), and the loops-screen specs it could
  disturb: `loops-text-scale`, `pins`, `j1-find-loop` (mobile and desktop), `loops-by-square`,
  `play-screenshots`, `a11y-audit`.
- The GB graph built with `build-graph.sh` (the service's own script, both builds), smoke test
  passed.

## Not done here

- No deploy: the graph, the Worker and the web app need the owner (order in
  `services/graphhopper/README.md`, "Loop options").
- Open access land (T40) is not part of the livestock notice yet.
- Water stops use the dog-data pins already on the phone (`water` = `amenity=drinking_water`); no
  routing towards water.
