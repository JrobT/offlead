# GH-WIRE: the tuned GraphHopper in the Worker, and a wider spur radius

London only (Clapham Common, 51.4638, -0.1502, from `pipeline/spikes/starts.json`).
The graph, the jar and the logs are in the git-ignored `pipeline/out/`.

## What changed

| Area                       | Change                                                                                                                                                                                                                                                      |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Worker profile             | `GRAPHHOPPER_PROFILE` defaults to `foot_green_tuned` (the server's profile). No custom model is sent by default.                                                                                                                                            |
| Worker round trip          | `round_trip.points = 4`, `headings = [round((seed x 137.5) mod 360) mod 360]` (the 11.1 docs: `heading`/`headings` "forces the initial direction" of a round trip, one value for the start point; `heading_penalty` stays at its default of 300).        |
| Worker length              | `round_trip.distance = target / (1.25 + 0.26 / km)`: GraphHopper's own factor, next to (not replacing) ORS's `1.025 + 0.54 / km`.                                                                                                                          |
| Worker `sendCustomModel`   | Off by default. When on, it sends **only the delta** (`router/graphhopper-delta.json`, equal to `pipeline/spikes/graphhopper/tuning-water-estates.json`): GraphHopper merges a request's model into the profile's, so the full model would apply twice.     |
| Worker test bound          | The "multipliers 0 to 1" check is gone: GraphHopper allows more than 1 (paths by water are x 2.2). It now requires positive finite numbers (or numeric strings, as the spike files write them), a boost for water and a penalty for estates.                |
| `services/graphhopper/`    | Production `config.yml`, the two models, `.gitignore`, `README.md` (build, run, memory, weekly rebuild). No Dockerfile or deploy.                                                                                                                          |
| Core `SPUR_DEFAULTS`       | `radiusMeters` 8 to **14**, so a tail that goes down a street and back on the opposite pavement (about 13 m wide) is cut.                                                                                                                                  |

## Files

| File | What it shows | What I fixed after reviewing it |
| --- | --- | --- |
| [`transcript.txt`](transcript.txt) | `pipeline/spikes/gh-wire-check.ts` against `wrangler dev` (:8790) and the production-config GraphHopper (:8991): `/loops` for Clapham Common at 2,880 m and 4,320 m, a table per request, 21 checks, and a headings check straight against GraphHopper. All pass. | The first run failed one check I had written too strictly ("four headings give three different first legs"): a start on a street can only leave along that street, so headings choose between its two directions. Check loosened and explained in the output. |
| [`curl.txt`](curl.txt) | The raw requests: `/loops` (a shuffle, seeds 8 to 10), the request the Worker sends to GraphHopper with the response's `road_class` details (lower case), and the log check. | The Worker's coordinates are cut to the first two points and ranges to the first few; a rejected request used a point outside London that I had picked arbitrarily, replaced by one that is plainly not a user's. |
| [`logging-control.txt`](logging-control.txt) | The same server **without** the WARN override, after one rejected and one normal request: both are logged, and the rejected one with its coordinates. | See "Logging" below: this changed the config. |
| [`loop-quality-before.txt`](loop-quality-before.txt), [`loop-quality-after.txt`](loop-quality-after.txt) | `loop-quality.ts --fixtures` before and after the 14 m radius (see below). | Absolute paths removed from the last line. |

## Integration test (item 2)

Real GraphHopper 11.1 on a Greater London extract (OSM data of 2026-10-26)
with `services/graphhopper/config.yml` as it is committed, `wrangler dev
--port 8790` with `GRAPHHOPPER_URL=http://localhost:8991` (http on localhost
is allowed).

| Target | Request length sent | Candidates | Median length | Within +-15% | Raw range | Path share per candidate |
| --- | --: | --: | --: | --: | --: | --: |
| 2,880 m | 2,149 m | 8 | 2,966 m (1.03x) | 5 of 8 | 2,163 to 3,549 m (0.75x to 1.23x) | 40% to 89% |
| 4,320 m | 3,297 m | 8 | 4,335 m (1.00x) | 6 of 8 | 3,489 to 4,417 m (0.81x to 1.02x) | 35% to 87% |

- **Pass criteria, all met:** at least 3 candidates; every candidate has
  `wayKinds` from `road_class`, with real path and road ranges (and no `other`
  here) from the first to the last point; the median is within +-15%; at least
  3 candidates are within +-15%.
- **The calibration holds in the median** (1.03x and 1.00x), but a single
  round trip is noisy: at 2.9 km the raw loops run from 0.75x to 1.23x. This
  is the raw length before the client trims spurs (which only shortens). That
  spread is why the Worker asks for 8 candidates and the client keeps the
  ones in its window; it is not a miscalibration.
- **Headings do something, within limits.** The first leg of each candidate
  follows its heading to the nearest direction the start street allows (349,
  169, 300, 54, 325 degrees for headings 0, 138, 275, 53, 328). Seeds 0 to 7
  have eight distinct headings (a unit test pins that).
- **Timing:** 0.8 to 1.2 s for 8 candidates (cold); the first call after
  start-up is the slowest.

## Spur radius 14 m (item 4)

`pnpm --filter @offlead/pipeline exec tsx spikes/loop-quality.ts --fixtures`,
the same 5 London starts x 4 targets, before and after:

| | Before (8 m) | After (14 m) |
| --- | --: | --: |
| Spurs (stubs) cut | 189 | **199** (+10) |
| Loops shown (after the quality bar) | 29 | **28** (-1) |
| Sets with at least 3 loops in the +-10% window | 14 of 20 | 14 of 20 |
| In the window as sent but short once trimmed | 28 | 28 |
| Median green share of picks | 0.37 | 0.36 |
| Median retraced / self-touches / road / park path | 0.02 / 0 / 0.43 / 0.31 | 0.03 / 0 / 0.43 / 0.32 |

- The count of cuts changed in 12 of the 20 sets: up in 10 (by 1 or 2) and
  down in 2 (Victoria Park, 20 and 40 min, by 1 each; I did not look into
  why, but a wider cut can take in two narrow ones).
- The one pick lost is Clapham Common, 5,000 steps: its best loop (38% green,
  31% park paths) is now shorter than the +-10% window once the extra tail is
  cut, so it is no longer shown. The two remaining picks are unchanged.
  Elsewhere the picks move by at most a point of green or park paths, and a
  self-touch count fell from 2 to 1 in Hampstead Heath, 5,000 steps.

**Core tests:**

- Moved from `pipeline/spikes/router-metrics.test.ts` into
  `packages/core/src/shape.test.ts` ("spur radius 14 m"): a tail whose way
  back is 13 m away is cut (about 200 m, net of the join), and two paths 20
  m apart are kept. `SPUR_DEFAULTS.radiusMeters` is pinned at 14.
- **Two existing tests changed on purpose:**
  1. *"ignores ... sharp V turns where two paths meet"*: its V had a 20
     degree angle, whose legs stay within 14 m of each other for about 40 m, so
     it is a stub at the new radius (and is cut, now pinned by a new test). The
     test's V is now 40 degrees: the legs are 14 m apart within 20 m of the tip,
     too shallow to cut, which is what the test is about.
  2. *"trims the Clapham fixture loop's dead end"*: the real London loop now
     has a third cut, a 34 m stub at vertices 3 to 6 (the way back runs along
     the other side of the path). Expected cuts are now `[30, 230, 40]` m.
- No other core, Worker, pipeline or web test changed.

## Logging (item 3): the brief's setting was not enough

The brief asked for `com.graphhopper.resources` at WARN so route points are
not logged. On 11.1 that logger writes one INFO line per request (client
address, user agent, profile, distance: no coordinates). The logger that does
log coordinates is **`com.graphhopper.http`**: `MultiExceptionMapper` logs
every rejected request at INFO with the message and a stack trace, e.g. "Point
0 is out of bounds: <lat>,<lon>". `config.yml` sets both to WARN.

[`logging-control.txt`](logging-control.txt) is the control (neither set);
`curl.txt` shows the committed config logging nothing for the same requests,
and zero matches for the start coordinates in its log after the whole run.

## Gate

`pnpm lint && pnpm typecheck && pnpm test` from the root: all pass. Tests
after this change: core 267 (+1 skipped; 3 new), worker 458, pipeline 87 (the
3 opposite-pavement tests moved to core), web 292.

## Not done here

- No Dockerfile, deploy or hosting (T3b proper); no CI job for the weekly UK
  build; the UK build was not run (London only), so its import time and heap
  are unmeasured.
- The Worker still has no health check of GraphHopper beyond its breaker.
