# Router spike: does a path-preferring router fix the loops?

**Question.** The founder said the loops (1) follow roads instead of paths,
(2) fold back and cross themselves, and (3) pick roads over good park paths.
openrouteservice (ORS) can't be steered, so does a router that prefers paths
fix this?

**Answer, after the review fixes.** Partly.

- **Fixes complaints 1 and 3.** A self-hosted **GraphHopper** with a
  path-preferring custom model puts loops on park paths. With the same 8
  candidates as ORS, the loops it would show have **56–69% park paths and
  27–40% road** at 40 min and longer. ORS today shows 16–43% park paths and
  55–82% road.
- **Its pass-rate edge comes from a local retry.** GraphHopper re-asks once
  when a seed misses the length, which is free locally. Without that retry
  it passes 31–50% of loops, about the same as ORS's 19–38%.
- **It doesn't fix complaint 2: the green loops are thin.**
  - GraphHopper's default round trip goes out to one point and back by
    another way. The loops it would show have median roundness 0.17–0.20;
    ORS's have 0.41–0.54.
  - The proposed roundness floor of 0.25 rejects most of the green
    GraphHopper loops. Its shown park-path share falls to ORS's level.
  - So shape has to be fixed when the loops are generated, not filtered
    out afterwards (see [Roundness](#roundness)).

Everything here is London, from the Clapham Common and Hampstead Heath
starts in `pipeline/spikes/starts.json`. All metrics are core's
(`packages/core/src/shape.ts`), computed as the app scores loops: dead-end
spurs are cut first, then the trimmed loop is measured.

## What was built

| File (`pipeline/spikes/`) | What it does |
| --- | --- |
| `router-setup.sh` | Fetches and verifies GraphHopper 11.1, BRouter 1.7.10, BRouter segments and Geofabrik extracts. Builds the green and busy-road areas and runs a timed import per region. Everything goes in `pipeline/out/tools` (git-ignored). |
| `router-servers.sh` | Starts and stops GraphHopper (one graph per region) and BRouter, by port. Regions and ports come from the git-ignored `pipeline/out/router-local.json`. |
| `graphhopper/foot-green.json` | GraphHopper **foot custom model** (see [Router configuration](#router-configuration)). |
| `graphhopper/areas.java` | Unions OSM green polygons into the `in_green` custom area, and buffers trunk to tertiary roads into `in_busy`. Runs on the JTS bundled in the GraphHopper jar. |
| `graphhopper/config.yml` | GraphHopper config: `foot_green` and stock `foot` profiles, flexible mode only (no CH or LM). |
| `router-brouter-walk.brf` | BRouter walking profile with the same relative costs. |
| `router-metrics.ts` (+ test) | Scores loops with core's `trimSpurs`, `loopShape` and `wayKindShares`. Adds a roadside share (pavements count as road) and roundness. Maps each router's way info to `path` / `road` / `other`. |
| `router-select.ts` | The pass rule and best-3 choice. It can also re-select stored results: on seeds 0–7, with a roundness floor, or with a roundness term in the rank. |
| `router-clients.ts` | GraphHopper, BRouter and ORS clients. ORS responses are cached on disk. |
| `router-waypoints.ts` | Park-waypoint selection from `park-loops.ts`, shared by all routers. |
| `router-loops.ts` | Generates and scores loops for every method and target. It logs each round trip's first attempt separately from the retried one. |
| `router-compare.html`, `router-screenshot.ts` | Side-by-side maps, one row per method, and full-page PNGs. Served on :8995. |
| `router-summary.ts` | The tables below, from the stored JSON. Needs no servers. |
| `graphhopper/foot-green-tuned.json`, `graphhopper/tuning-water-estates.json` | The tuned model (profile `foot_green_tuned`) and the same rules as a per-request delta (see [Tuning](#tuning)). |
| `router-tuning.ts`, `router-tuning-table.ts` | Before and after pages, and the one-row-per-run tuning table. |

## How to run it

```sh
export JAVA_HOME=<a Java 21 JDK>     # see docs/evidence/lessons.md
cd pipeline

# Once: tools, a BRouter segment and an extract (each checksum is verified; a mismatch stops the script).
zsh spikes/router-setup.sh tools
zsh spikes/router-setup.sh segment W5_N50
zsh spikes/router-setup.sh extract europe/united-kingdom/england/greater-london
zsh spikes/router-setup.sh import greater-london        # green, busy, water and residential areas, then the graph

# Servers (ports from out/router-local.json; default London :8992/:8993, BRouter :8994).
zsh spikes/router-servers.sh start
zsh spikes/router-servers.sh status

# Generate and score (ORS is called only for the ors-* methods, and cached).
pnpm exec tsx spikes/router-loops.ts --ids clapham-common,hampstead-heath \
  --targets 20m,40m,60m,5000s --gh http://localhost:8992 \
  --roads out/tools/work/roads-greater-london.geojsonseq \
  --out out/router-spike/london --dev-vars ../apps/worker/.dev.vars
pnpm exec tsx spikes/router-loops.ts --calibrate --gh http://localhost:8992 \
  --out out/router-spike/calib-london          # length ratios for the constants

# Tables, then screenshots (serves the pipeline folder on :8995 while it runs).
pnpm exec tsx spikes/router-summary.ts out/router-spike/london
pnpm exec tsx spikes/router-screenshot.ts --dir london --out ../docs/evidence/ROUTER \
  clapham-common-40m clapham-common-60m hampstead-heath-40m hampstead-heath-60m

zsh spikes/router-servers.sh stop
```

Private starts and recorded walks go in git-ignored files under `out/`,
passed with `--starts` and `--reference`, and so do their outputs.

## Method

- **Targets:** 20 min (1.44 km), 40 min (2.88 km), 60 min (4.32 km) and
  5,000 steps (3.50 km), using core's `goalToDistance`.
- **Methods (rows on the maps):**

  | Method | How it makes loops | Candidates per start and target |
  | --- | --- | --: |
  | GraphHopper round trip | `algorithm=round_trip` with `foot_green`. A seed that misses ±8% is retried once, with the request scaled by target ÷ actual. Its first attempt is also logged on its own, as "first attempt only". | 20 (seeds 0–19) |
  | GraphHopper park waypoints | Waypoints from `park-loops.ts`, routed start → A → B (→ C) → start with `pass_through` | up to 16 |
  | BRouter park waypoints | Same waypoints, `offlead-walk` profile | up to 16 |
  | BRouter round trip | BRouter's round-trip engine (`engineMode=4`), with the same single retry, also logged without it | 12 |
  | ORS park waypoints | The prototype as it is (detour 1.6, ±20%, 25° spread) | up to 6 |
  | ORS round trip (today) | Calibrated `target ÷ (1.025 + 0.54/km)`, points 3, seeds 0–7, no retry | 8 |

  The headline GraphHopper numbers use **seeds 0–7 only**, to match ORS's 8.
  The 20-seed rows are kept for reference.

- **Calibration** (`--calibrate`) was fitted on the five London starts,
  **which include the two starts the results are tested on**, so the
  length hit rate is flattered for these starts.
  - GraphHopper round trip: actual ÷ requested ≈ 0.92 + 0.47/km.
  - BRouter round trip: actual ÷ circle radius ≈ 6.06 + 1.5/km.
  - Waypoint detour (network length ÷ straight-line perimeter): 1.51 for
    both routers.

- **Pass rule** (on the loop after core's `trimSpurs` cuts dead ends of up
  to 600 m in and out, as the app shows it):
  - length within ±10%;
  - retraced ≤ 15% (core `loopShape`: any direction, 120 m of stem free);
  - ≤ 2 self-touches (core `loopShape`).

  No spur is left to show. Longer dead ends stay on the loop, and
  "retraced" charges for them.
- **Ranking:** park-path share + ½ green share − road share. A loop is
  skipped if more than 60% of it is within 20 m of a loop already picked.
- **Metrics:**
  - **Park paths:** core `wayKindShares`, strictly inside green.
  - **Green:** core `greenShare` over OpenFreeMap polygons.
  - **Roads:** the share within **10 m of a car-road centreline**
    (residential and up, from OSM). This is the larger of that and the
    router's own road share. Every router reports separately mapped
    pavements as footways.
  - **Retraced and self-touches:** core `loopShape`.
  - **Spurs cut:** core `trimSpurs`.
  - **Roundness:** 4π·area ÷ length² (1 for a circle, 0.785 for a square,
    0 for an out-and-back).
- **ORS budget:** 143 calls in total, all cached. Re-scoring needed none.

## Results: London (Clapham Common + Hampstead Heath)

Data: [`london-loops.csv`](london-loops.csv) (every generated loop with all
metrics, including `roundness`).

### Pass rate, same 8 candidates (all generated loops)

| Method | 20 min | 40 min | 5,000 steps | 60 min |
| --- | --: | --: | --: | --: |
| GraphHopper round trip, seeds 0–7, with retry | 6/16 (38%) | 11/16 (69%) | 10/16 (63%) | 11/16 (69%) |
| GraphHopper round trip, seeds 0–7, **first attempt only** | 1/16 (6%) | 5/16 (31%) | 8/16 (50%) | 6/16 (38%) |
| GraphHopper round trip, 20 seeds, with retry | 15/40 (38%) | 23/40 (57%) | 20/40 (50%) | 29/40 (73%) |
| BRouter round trip, with retry / first attempt | 17% / 25% | 33% / 33% | 29% / 21% | 38% / 25% |
| GraphHopper park waypoints | none | 0/8 | 5/15 (33%) | 6/22 (27%) |
| BRouter park waypoints | none | 0/8 | 1/15 (7%) | 1/22 (5%) |
| ORS park waypoints (prototype) | none | 1/5 (20%) | 1/6 (17%) | 2/9 (22%) |
| ORS round trip (today) | 4/16 (25%) | 6/16 (38%) | 4/16 (25%) | 3/16 (19%) |

### What the maps show (best 3 passing per start; medians)

| Method | Target | Shown | Park paths | Green | Roads | Retraced | Self-touches | Roundness |
| --- | --- | --: | --: | --: | --: | --: | --: | --: |
| GraphHopper round trip, seeds 0–7 | 20m | 4 | 19% | 21% | 65% | 0% | 0.0 | 0.39 |
| GraphHopper round trip, seeds 0–7 | 40m | 6 | **69%** | 71% | **27%** | 6% | 1.0 | 0.17 |
| GraphHopper round trip, seeds 0–7 | 5000s | 6 | **59%** | 61% | **37%** | 5% | 1.0 | 0.18 |
| GraphHopper round trip, seeds 0–7 | 60m | 6 | **56%** | 59% | **40%** | 5% | 1.0 | 0.20 |
| GraphHopper round trip, first attempt, seeds 0–7 | 40m / 5000s / 60m | 5 / 5 / 5 | 58% / 53% / 39% | 62% / 55% / 41% | 35% / 44% / 55% | ≤ 5% | 1.0 | 0.12–0.23 |
| GraphHopper park waypoints | 5000s / 60m | 4 / 6 | 82% / 80% | 84% / 85% | 16% / 23% | 4% / 8% | ≤ 0.5 | 0.36 / 0.28 |
| BRouter park waypoints | 5000s / 60m | 1 / 1 | 60% / 89% | 62% / 89% | 34% / 7% | ≤ 3% | 0.0 | 0.31 / 0.37 |
| BRouter round trip | 20m / 40m / 5000s / 60m | 4 / 5 / 4 / 6 | 1% / 25% / 30% / 34% | 1–37% | 87% / 56% / 62% / 61% | ≤ 6% | ≤ 0.5 | 0.34–0.40 |
| ORS park waypoints (prototype) | 40m / 5000s / 60m | 1 / 1 / 2 | 30% / 49% / 19% | 43% / 60% / 20% | 65% / 49% / 80% | ≤ 8% | ≤ 0.5 | 0.35–0.42 |
| ORS round trip (today) | 20m | 4 | 3% | 3% | 94% | 3% | 0.5 | 0.45 |
| ORS round trip (today) | 40m | 6 | 27% | 28% | 67% | 0% | 0.0 | 0.44 |
| ORS round trip (today) | 5000s | 4 | 43% | 45% | 55% | 1% | 0.5 | 0.41 |
| ORS round trip (today) | 60m | 3 | 16% | 19% | 82% | 0% | 0.0 | 0.54 |

The full tables, all 20-seed and first-attempt variants included, come
from `router-summary.ts`.

**The other three London starts** (Victoria Park, Greenwich Park,
Wandsworth Common) were run with the local routers only. The pattern holds
over all five starts:

- GraphHopper round trip on seeds 0–7 passes 33% / 70% / 70% / 73% at
  20 / 40 / 5,000 steps / 60 with the retry. On its first attempt alone it
  passes 13% / 30% / 43% / 38%.
- Its shown loops have 22% / 67% / 63% / 47% park paths.

### Where verdicts changed when re-scored with core's metrics

The first version of this spike used its own spur detector and failed every
loop with a spur over 50 m. Core cuts spurs (≤ 600 m in and out) before
measuring, as the app does. Everything else in its retrace and touch rules
also follows core now.

- **BRouter round trip:** from almost nothing passing (spurs in 83–97% of
  loops) to 29–38% passing at 40 min and longer. Its circle waypoints sit
  on dead ends, which are now cut. Its shown loops are still mostly streets
  (56–62% roads, 25–34% park paths), and on Hampstead Heath it now finds
  real Heath loops (77–89% park paths at 60 min).
- **GraphHopper park waypoints:** from 0–20% to 27–33% passing at 5,000
  steps and 60 min. Its shown loops are the greenest of any method (80–82%
  park paths). It still has no combinations at 20 min and none passing at
  40 min.
- **ORS park waypoints:** from 0–17% to 17–22%.
- **GraphHopper round trip:** from 33–38% to 50–73% (20 seeds). Most of its
  failures were spurs at the random waypoint, which are now cut.
- **ORS round trip:** roughly unchanged (19–38%).

**Core limitation found:**

- On Hampstead Heath 40 min, a GraphHopper loop goes down a street and
  comes back on the opposite pavement, about 13 m away. Core's 8 m radius
  neither cuts that as a spur nor charges it as retrace, so the loop passes
  with a visible tail (the third GraphHopper map in
  `hampstead-heath-40m.png`).
- The spike's first detector (15 m) caught it. Worth a core follow-up.

### Roundness

Roundness is 4π·area ÷ length². Unit-tested: circle ≈ 1, square ≈ 0.785,
out-and-back ≈ 0.

Re-selecting with the proposed rule (reject loops under 0.25) on seeds 0–7,
pooled over 40 min, 5,000 steps and 60 min:

| Roundness floor | GraphHopper pass rate | Its shown loops: park paths / roads / roundness | ORS pass rate | ORS shown park paths |
| --: | --: | --- | --: | --: |
| none | 32/48 (67%) | 65% / 32% / 0.19 | 13/48 (27%) | 34% |
| 0.10 | 27/48 (56%) | 63% / 32% / 0.21 | 13/48 (27%) | 34% |
| 0.12 | 25/48 (52%) | 63% / 32% / 0.21 | 12/48 (25%) | 34% |
| 0.15 | 21/48 (44%) | 63% / 44% / 0.24 | 12/48 (25%) | 34% |
| 0.20 | 16/48 (33%) | 53% / 59% / 0.35 | 11/48 (23%) | 20% |
| **0.25** | **11/48 (23%)** | **20% / 68% / 0.45** | 11/48 (23%) | 20% |

- **The 0.25 floor rejects most GraphHopper loops,** and the survivors are
  street loops (20% park paths). The green GraphHopper loops are the
  skinny ones.
- **Proposal:** use a floor of about **0.12**. It only rejects the slivers,
  such as up one path and back down the parallel one, or figure-eights
  (Hampstead 60 min shows one at 0.01). It keeps 63% park paths.
- **The real fix is rounder candidates.** GraphHopper's default
  `round_trip.points` is 2: one waypoint, out and back. More points make a
  polygon tour. This is Part B (tuning).

## Evidence files, judged by eye

| File | What it shows | What I see as the founder would | Fixed after review |
| --- | --- | --- | --- |
| [`clapham-common-40m.png`](clapham-common-40m.png) | 40 min from a street north of Clapham Common | GraphHopper: all three loops cross the Common (58–65% park paths), but two are thin (roundness 0.06 and 0.12). BRouter round trip: street loops, one along the Common's edge. ORS today: one Common loop (34%) and two street blocks (0%). Waypoints: nothing passes. | Spurs are now cut as the app does, so the maps show the trimmed loop, and orange dots mark where a spur was cut. |
| [`clapham-common-60m.png`](clapham-common-60m.png) | 60 min | GraphHopper round trip: 40–46% park paths, but its first loop is a ladder (0.03). GraphHopper waypoints: two Common loops (81–84%) with 13–15% retrace, and one street circuit. BRouter round trip and ORS: mostly streets (16–38%). | — |
| [`hampstead-heath-40m.png`](hampstead-heath-40m.png) | 40 min from Gospel Oak | GraphHopper: three Heath loops (73–84%). One is a hairpin (0.01), and one has the opposite-pavement tail noted above. BRouter round trip finds a good pond loop (52%). ORS today: 51%, 54% and 20%. | The tail is a core limitation (8 m radius), recorded above. |
| [`hampstead-heath-60m.png`](hampstead-heath-60m.png) | 60 min | The greenest page. GraphHopper has one clean Heath circuit (88%, roundness 0.28), a hairpin (0.12) and a figure-eight (0.01). GraphHopper waypoints: two good Heath loops (79–89%, roundness 0.37–0.39). BRouter round trip and waypoints: Heath loops at 77–89% once their spurs are cut. ORS today: one loop (47%). | — |
| [`london-loops.csv`](london-loops.csv) | Every generated London loop and its metrics | — | `roundness`, `rawDistanceM` and first-attempt rows added; header built from the metrics. |
| [`tuning/clapham-common-40m.png`](tuning/clapham-common-40m.png), [`tuning/clapham-common-60m.png`](tuning/clapham-common-60m.png), [`tuning/hampstead-heath-40m.png`](tuning/hampstead-heath-40m.png), [`tuning/hampstead-heath-60m.png`](tuning/hampstead-heath-60m.png) | GraphHopper before (top row) and after tuning (bottom row) | See [Tuning](#tuning): rounder Heath circuits, the ladders and figure-eights gone, park paths kept | The tuning pages draw the reference walk last; London pages have none. |

## Router configuration

**GraphHopper `foot_green`**, relative priorities (from
`graphhopper/foot-green.json`):

| Way | Priority | | Way | Priority |
| --- | --: | --- | --- | --: |
| Path, footway, track or bridleway in green | ≈ 1.0 (0.35 × 2.8) | | Residential, service, unclassified | 0.25 |
| Same, not in green | 0.35 | | Tertiary | 0.10 |
| Pavement (`footway=sidewalk`) | 0.25 | | Primary, secondary, trunk | 0.04 |
| Cycleway | 0.30 | | Not in green, within 15 m of a trunk-to-tertiary road (`in_busy`) | × 0.35 |

- Green is a custom area (`custom_areas.directory`): the OSM union of core's
  `GREEN_ALLOWLIST` tags plus commons.
- `distance_influence` is 30.
- Docs checked: GraphHopper 11.1 `docs/core/custom-models.md` and
  `custom-areas-and-country-rules.md`.

**BRouter `offlead-walk`:** the same cost ratios. Green uses
`estimated_forest_class` and busy roads `estimated_noise_class`.

## Hosting

Measured on an M-series Mac (18 cores, 64 GB) with Java 21. "Peak RSS" is
the whole JVM.

| Router | Data | Build | Peak RSS (build) | Disk | Serving RSS | Query |
| --- | --- | --- | --: | --: | --: | --- |
| GraphHopper 11.1 | A small county extract, 33 MB `.pbf` | Import 11 s; green union 17 s | 1.9 GB | Graph 20 MB, areas 9 MB | 0.74 GB | — |
| GraphHopper 11.1 | Greater London, 130 MB `.pbf` | Import 48 s (21 s without the busy area); green union 11 s, busy band 9 s | 2.5 GB | Graph 71 MB, areas 8 MB | 1.9 GB (`-Xmx3g`) | 4.3 km round trip: median 292 ms, max 478 ms |
| GraphHopper 11.1 | **United Kingdom**, 2.28 GB `.pbf`: 14.4 M nodes, 17.5 M edges | Import 3.6 min, with London's areas as placeholders | 7.6 GB (`-Xmx24g`; heap peaked at 4.6 GB) | Graph 1.1 GB | 2.4 GB (`-Xmx3g`), up in 4 s | 4.3 km round trip: median 353 ms, max 536 ms |
| BRouter 1.7.10 | `W5_N50.rd5`, 139 MB (London and southern England west of Greenwich) | None: brouter.de publishes segments weekly | — | 139 MB | 0.27 GB (`-Xmx256M`) | 3-leg loop: median 88 ms |
| BRouter 1.7.10 | **GB**: 7 tiles, about 295 MB | None | — | about 295 MB | about 0.3–0.5 GB | — |

**UK-wide green area: not finished.**

- The single-threaded JTS union of every UK green polygon (1.3 GB of
  GeoJSON) was still running after 23 min, at up to 13 GB RSS. I stopped
  it.
- In London the areas added 27 s to a 21 s import, so a real UK build will
  take longer than 3.6 min.
- Build the areas per region (seconds each), or send the app's own green
  polygons per request as custom-model `areas`.

**GB estimate:** a 1.1 GB graph and about 3 GB of heap. Budget an 8 GB VM
with 20 GB of disk.

**Where it could run** (prices checked 2026-10-27):

| Option | Fits | Cost | Notes |
| --- | --- | --- | --- |
| Oracle Cloud Always Free, Ampere A1 | 2 OCPU / 12 GB, 200 GB block storage | £0 | Oracle may reclaim an instance it deems idle: 95th-percentile CPU, network and memory all under 20% over 7 days. Free Arm capacity is often short. |
| Hetzner CAX21 / CX33 (4 vCPU, 8 GB, 80 GB) | GraphHopper GB | €8.99–10.99 a month | The cost-optimised plans showed "currently unavailable" when checked. Regular-performance CPX32 is €35.99 a month. |
| Fly.io | 8 GB machine | No free tier for new orgs. Shared-cpu-2x 2 GB is $13.39 a month, plus $6 per extra GB. | An 8 GB machine is roughly $50 a month. |
| Cloudflare Containers | standard-3: 8 GiB | Workers Paid; always-on is about $52 a month for memory | A cold start reloads a multi-GB graph. Not a fit. |
| GraphHopper hosted API | — | Free plan: non-commercial, no flexible mode, so no custom models. Basic is €69 a month. | — |

**Operations burden:**

- **GraphHopper:** one JVM. A weekly rebuild means downloading GB, building
  the areas per region, and importing in minutes. It needs a VM with 8 GB
  or more, TLS, a health check and restarts. About 0.3 s of CPU per round
  trip.
- **BRouter:** no build and weekly segment downloads, but brouter.de
  publishes no checksums (the segment hash is pinned and has to be
  re-pinned each week).
- **Both:** this is Offlead's first always-on server, with ORS as the
  fallback.

## Tuning

**Goal.** Round circuits along water, brooks and green corridors, rather than
"out to one big green space and back" or zig-zags through housing.

GraphHopper was tuned against a recorded reference walk in a private test
area. That walk and every number from that area stay in git-ignored files.
London is the guard: **a change that made London worse was rejected.**

**What was tried** (`router-loops.ts` options; models in `graphhopper/`):

- **Round-trip shape.** `round_trip.points` N makes N − 1 waypoints, each
  360/N degrees on from the last, so 2 (GraphHopper's default for short
  loops) is out and back.
  - Tried N = 3, 4 and 5, with the first heading spread by the golden angle
    over the seeds (`--gh-rt-points`, `--gh-rt-headings`).
  - Recalibrated on London for each N (`--gh-rt-ratio`). For N = 4,
    actual ÷ requested ≈ 1.25 + 0.26/km.
- **Water and estates.** Two new custom areas (`router-setup.sh water|residential`):
  - a 25 m band along rivers, streams and canals and round lake and pond
    edges (`in_water`);
  - `landuse=residential` (`in_residential`).

  Paths by the water were multiplied by 1.6, 2.2 or 3. Anything in housing
  and not green or by water was multiplied by 0.6, 0.45 or 0.35.
- **Corridor loops** (`gh-cc`). Our own N − 1 waypoints on a circle through
  the start, each moved to the nearest green-area or water-band edge within
  300 m, routed with `pass_through`.
- **Selection.** A 0.12 roundness floor, and a roundness term in the rank
  (`--min-roundness`, `--roundness-weight`).

**London guard** (Clapham Common + Hampstead Heath, 40 min, 60 min and 5,000
steps pooled; seeds 0–7; best 3 shown per start; core metrics):

| Run | Pass (seeds 0–7) | Shown | Park paths | Green | Roads | Retraced | Touches | Roundness |
| --- | --: | --: | --: | --: | --: | --: | --: | --: |
| Baseline (foot_green, default points = 2) | 32/48 (67%) | 18 | 64% | 66% | 32% | 5% | 1.0 | 0.18 |
| points 3, spread headings | 27/48 (56%) | 18 | 55% | 57% | 36% | 3% | 1.0 | 0.23 |
| points 4, spread headings | 32/48 (67%) | 17 | 48% | 48% | 37% | 1% | 1.0 | 0.25 |
| points 5, spread headings | 32/48 (67%) | 18 | 38% | 41% | 53% | 1% | 1.0 | 0.33 |
| points 3 + water ×1.6, estates ×0.6 | 29/48 (60%) | 17 | 67% | 68% | 33% | 3% | 1.0 | 0.19 |
| points 4 + water ×1.6, estates ×0.6 | 31/48 (65%) | 18 | 56% | 58% | 34% | 3% | 1.0 | 0.25 |
| **points 4 + water ×2.2, estates ×0.45 (tuned)** | **33/48 (69%)** | 18 | **65%** | 67% | **31%** | 4% | 1.0 | **0.24** |
| points 3 + water ×2.2, estates ×0.45 | 27/48 (56%) | 18 | 55% | 57% | 38% | 2% | 1.0 | 0.21 |
| points 4 + water ×3, estates ×0.35 | 29/48 (60%) | 17 | 37% | 38% | 56% | 2% | 1.0 | 0.31 |
| Corridor loop, 4 points | 20/48 (42%) | 17 | 55% | 58% | 43% | 5% | 1.0 | 0.30 |
| Corridor loop, 4 points, water edges + water/estates ×1.6/0.6 | 18/48 (38%) | 15 | 31% | 33% | 54% | 4% | 1.0 | 0.29 |
| Corridor loop, 3 points, water edges + water/estates ×1.6/0.6 | 16/48 (33%) | 14 | 64% | 66% | 35% | 6% | 0.5 | 0.30 |

The tuned run with a 0.12 roundness floor: 31/48 (65%) pass, 58% park
paths, 37% roads, roundness 0.25. The baseline with the same floor: 52%
pass, 62% park paths, 32% roads.

**Reading it:**

- **More points alone trade green for shape.** Four points take London
  roundness from 0.18 to 0.25 but drop park paths from 64% to 48%: the
  extra waypoints land in streets.
- **The water and estate weights win the green back.** At ×2.2 and ×0.45,
  London, pooled over the six sets, matches the baseline on park paths (65% vs 64%), roads (31% vs
  32%) and pass rate (69% vs 67%), with rounder loops (0.24 vs 0.18) and
  less retrace (4% vs 5%).
- **Pushing harder breaks London.** At ×3 and ×0.35 the router detours
  along canals and streets and park paths fall to 37%.
- **In the private area** the tuned run's shown loops follow the reference
  walk much more closely and cover more of it, with more park paths and no
  more road. The numbers stay in the git-ignored output.
- **Our own corridor loops were rounder** (0.30) but passed less often (33–42%),
  and need the corridor search in the Worker. Not adopted.
- **A roundness term in the rank** (weight 0.25–0.5) pushed London towards
  round street loops (park paths 44%). Not adopted.
- **The 0.12 floor** costs the tuned run 7 points of London park paths, so
  it's optional. Four points already removed most slivers.

**By eye** (`tuning/*.png`, baseline row above tuned row):

- *Hampstead Heath 60 min:* the tuned first loop is a round Heath circuit
  past the ponds (90% park paths, roundness 0.35). It replaces the
  baseline's hairpin (0.12) and figure-eight (0.01).
- *Hampstead Heath 40 min, the one set that got worse:* the tuned first
  loop is a round pond circuit (83%). But the other two picks fall from the
  baseline's 82% and 73% to 54% and a street loop (15%). At 40 min, four
  waypoints often land off the Heath.
- *Clapham Common 60 min:* better. Two tuned loops go round the Common
  (73% and 75% park paths), against the baseline's 40–46% and a ladder
  (0.03).
- *Clapham Common 40 min:* the tuned loops still cross the Common (61–68%).
  The baseline's ladder (0.06) is gone. One tuned loop is mostly streets
  (37%), and one is still thin (0.13).
- *In the private area* (local pages): tuned loops head for the lakes and
  the water corridors the reference walk uses, and are rounder. Near the
  start they still zig-zag through estate footpaths, and one of three
  crosses itself.

**Opposite-pavement tails are common enough to fix in core.**

- Re-trimming every tuned loop with a 14 m spur radius instead of core's
  8 m cuts more than 30 m from 18% of London loops (about 150 m each) and
  8% of private-area loops (about 250 m each).
- Proposal for core: `SPUR_DEFAULTS.radiusMeters` 8 → 14. The cases are
  pinned in `router-metrics.test.ts`:
  - a tail back on the opposite pavement, 13 m away: the 8 m default keeps
    it, 14 m cuts it;
  - two different paths 20 m apart: 14 m leaves them alone.
- Not changed here: `shape.ts` belongs to scoring.

**The tuned model** is `graphhopper/foot-green-tuned.json`, profile
`foot_green_tuned`.

- `foot_green` plus `in_water` paths × 2.2 and `in_residential` (not green,
  not water) × 0.45.
- Use it with `round_trip.points: 4`, `headings: [(seed × 137.5) mod 360]`
  and request length = target ÷ (1.25 + 0.26/km), calibrated on London.
- `graphhopper/tuning-water-estates.json` holds the same two rules as a
  per-request delta (GraphHopper merges a request's `custom_model` into the
  profile's).
- With the two new areas the London import takes 121 s, up from 48 s.

```sh
# Reproduce (after router-setup.sh water/residential/import and router-servers.sh start):
pnpm exec tsx spikes/router-loops.ts --ids clapham-common,hampstead-heath --targets 40m,60m,5000s \
  --methods gh-rt --gh http://localhost:8992 --roads out/tools/work/roads-greater-london.geojsonseq \
  --gh-profile foot_green_tuned --gh-rt-points 4 --gh-rt-headings --gh-rt-ratio 1.25,0.26 \
  --out out/router-spike/tune-final-london
pnpm exec tsx spikes/router-tuning-table.ts out/router-spike/tune-base-london:Baseline \
  out/router-spike/tune-final-london:Tuned
pnpm exec tsx spikes/router-tuning.ts --out out/router-spike/tuning-london \
  out/router-spike/tune-base-london:Baseline out/router-spike/tune-final-london:Tuned
pnpm exec tsx spikes/router-screenshot.ts --dir tuning-london --out ../docs/evidence/ROUTER/tuning \
  clapham-common-40m clapham-common-60m hampstead-heath-40m hampstead-heath-60m
```

## Recommendation

What the evidence supports after the review fixes:

1. **Adopt self-hosted GraphHopper** with `foot_green` and core's spur
   trimming (decision 45).
   - With the same 8 seeds its shown loops have 56–69% park paths vs ORS's
     16–43%, and 27–40% roads vs 55–82%.
   - Keep the **length retry**: it is what lifts the pass rate above ORS's.
     Without it the rates are similar.
   - Generate 8–20 candidates per request on the server and keep ORS as
     the fallback.
2. **Use the tuned profile for shape and setting.** The default round trip
   (one waypoint, out and back) makes thin loops (roundness ≈ 0.2).
   - `foot_green_tuned` with `round_trip.points: 4` and spread headings
     keeps London as green as before (65% park paths, 31% roads) with
     rounder loops (0.24). It also follows water and avoids estates where
     that matters (see [Tuning](#tuning)).
   - Don't use a 0.25 roundness floor: it removes almost every green loop.
     A 0.12 floor is optional.
   - Recalibrate the Worker's GraphHopper length for 4 points:
     actual ÷ requested ≈ 1.25 + 0.26/km.
3. **Park waypoints through GraphHopper** are the greenest passing loops at
   5,000 steps and 60 min (80–82% park paths). But they pass only a third
   of the time, never at 20–40 min, and need the waypoint search. They're
   at most a complement for longer walks.
4. **Drop BRouter.** With spurs cut it passes as often as ORS, but its loops
   are 56–62% road.

**Risks:**

- the first always-on server, with a weekly rebuild;
- the UK-wide green area must be built per region;
- calibration was fitted on the test starts;
- core's 8 m radius misses opposite-pavement tails (proposed: 14 m);
- the estate zig-zags near a start aren't fully gone;
- GraphHopper is Apache-2.0 and the data ODbL (attributed).

## Deviations from the brief

- **BRouter has a round-trip mode** (BRouter 1.7: `engineMode=4`), added
  as a sixth row.
- **Road share is geometric** (beside a car road), not only the routers'
  way kinds. The way-kind share is `onRoad` in the CSV.
- **Local round trips get one length retry.** Both the first attempt and
  the retried result are reported. ORS gets none.
- **The UK measurement used the `united-kingdom` extract**, which includes
  Northern Ireland.

## Sources

- GraphHopper 11.1 release and SHA-256 digest:
  https://github.com/graphhopper/graphhopper/releases/tag/11.1 (2026-09-29).
- GraphHopper custom models:
  https://github.com/graphhopper/graphhopper/blob/11.1/docs/core/custom-models.md
  ·
  https://github.com/graphhopper/graphhopper/blob/11.1/docs/core/custom-areas-and-country-rules.md
- BRouter 1.7.10 release and digest:
  https://github.com/abrensch/brouter/releases/tag/v1.7.10 (2026-07-17).
  Pseudo-tags:
  https://github.com/abrensch/brouter/blob/v1.7.10/docs/developers/environmental_considerations_and_pseudo_tags.md
  · segments: https://brouter.de/brouter/segments4/
- Geofabrik extracts and `.md5`: https://download.geofabrik.de/
- Oracle Always Free:
  https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm
- Hetzner: https://www.hetzner.com/cloud/cost-optimized ·
  https://www.hetzner.com/cloud/regular-performance
- Fly.io: https://docs.fly.io/about/pricing
- Cloudflare Containers: https://developers.cloudflare.com/containers/pricing/
- GraphHopper hosted plans: https://www.graphhopper.com/pricing/
