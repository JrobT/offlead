# GH-WEEKLY: a weekly GraphHopper build that fits the 24 GB Oracle box

Production facts (from the coordinator): the first UK build on the Oracle A1
box (4 OCPU, 23 GB usable) ran out of an 8 GB heap in the green areas step; a
retry with `AREAS_XMX=18g` sat in the same step for over 75 minutes at 18.2 GB
resident and was stopped. The live server (`-Xmx10g -Xms6g -XX:+AlwaysPreTouch`,
container limit 14g) cannot run beside a build that size.

Everything below was measured on an M-series Mac (macOS, Java 21, osmium 1.19.1,
GraphHopper 11.1's bundled JTS 1.20) with `/usr/bin/time -l` (peak resident
memory) and `-Xlog:gc` (heap in use after each collection). Inputs: the Greater
London extract (129 MB, 2026-10-26) and the GB extract (2,278 MB, 2026-10-28),
both already in the main checkout's git-ignored `pipeline/out/`. Nothing from
them is committed.

## What was wrong, step by step

| Step | Old tool | Why |
| --- | --- | --- |
| Read the input | London green: 240 MB of heap for a 28 MB file. UK green: **out of an 8 GB heap after 18 s** (reproduces production). | `readTree` of the whole GeoJSON: about 8 times the file. |
| Water band | London: **2 GB of heap** for an 8 MB file, 155 s. UK: **out of an 18 GB heap after 94 s**. | One `buffer` of every water line at once. |
| Green union (input streamed) | UK: still running after **40 min**, one core busy, about 3.5 GB of heap. | One cascaded union of 1.1 million polygons falls back to JTS's snapping overlay (`LineStringSnapper`, seen with `jstack`). |
| Water as one OverlayNG union of cell bands | UK: `TopologyException` after 7 min, 8.9 GB of heap. | One region-wide overlay of 20 million vertices. |

The area inputs grow much faster than the extract: against London, the UK
extract is 17 times bigger, but its green file is 47 times (1.33 GB), water 99
times (828 MB), residential 20 times (265 MB) and roads 15 times (949 MB).

## The fix (`pipeline/spikes/graphhopper/areas.java`)

1. **Streamed input.** Every area is exported as GeoJSON lines
   (`osmium export -f geojsonseq -x print_record_separator=false`) and read one
   feature at a time; a FeatureCollection is streamed too. On London this alone
   left green, busy and residential byte-identical.
2. **Built a cell at a time.** The parts go into an STR-tree. For each 0.02
   degree cell, the parts that reach it are clipped to the cell plus a margin
   (0.001 degree, plus the water band's width), joined (a union; for water, one
   buffer of its lines at the whole collection's scale, as before), simplified
   (1.5 m, as before) and clipped to the cell. The output is the cells' pieces:
   polygons that touch along cell edges and never overlap, so GraphHopper's
   even-odd point-in-polygon test still reads overlaps correctly.
3. **Robust overlays.** OverlayNG with its own fallbacks; if that still throws
   (an OSM polygon that stays invalid after `buffer(0)`, seen once in the UK
   green), the inputs are fixed with `GeometryFixer` and snap-rounded to 1e-7
   degrees.

## Memory and time

Smallest heap that finishes, London (bisected to 8 or 16 MB):

| Area | Old | New |
| --- | --- | --- |
| green | 240 MB | 40 MB |
| busy | 240 MB | 96 MB |
| water | 1,984 MB | 96 MB |
| residential | 144 MB | 48 MB |

The UK, new tool (`-Xmx16g` unless noted; "heap" is the most in use after a
collection, which at 16g includes garbage not yet collected):

| Area | Input | Time | Peak resident | Heap | Output |
| --- | --- | --- | --- | --- | --- |
| green | 1.97 M features, 1.13 M kept | 183 s | 4.7 GB | 3.4 GB | 818,057 pieces, 18.7 M vertices, 452 MB |
| busy | 2.35 M roads, 654 k busy | 57 s | 3.2 GB | 1.6 GB | 84,468 pieces, 4.5 M vertices, 174 MB |
| water | 1.12 M features, 1.01 M kept | 713 s | 15.5 GB | 8.4 GB | 335,699 pieces, 20.7 M vertices, 796 MB |
| water at `-Xmx8g` | | 888 s | 8.3 GB | 5.5 GB after a full collection | the same |
| residential | 420 k polygons | 49 s | 4.0 GB | 0.9 GB | 442,494 pieces, 6.5 M vertices, 157 MB |

All four UK areas take about 17 minutes in all on this Mac and need well under
8 GB of heap; `AREAS_XMX=12g` leaves room. The Ampere cores are slower, so
expect roughly twice the time on the box.

## Next blocker: the size of the UK areas (import and serving)

(Round 2, below, fixes the import and finds the real serving blocker.)

The UK import with the new areas (GraphHopper 11.1, `-Xmx16g`) **ran out of
heap after 58 minutes**. GraphHopper loads the areas and reads the extract in
about 4.5 minutes (14.4 M nodes, 17.5 M edges), with 15.4 GB of the heap in use
after full collections from then on. Its subnetwork step runs one profile at a
time on one thread and tests every edge against the custom areas (`jstack`:
`PreparedPolygon.intersects`): 47 minutes for `foot_green`, 17 s for `foot`
(no areas); the heap ran out at the start of `foot_green_tuned`.

The areas themselves, loaded and prepared as GraphHopper does
(`PreparedGeometryFactory.prepare`, indexes built), hold **9.9 GB of heap**:
green 3.9 GB (18.7 M vertices), water 3.7 GB (20.7 M), residential 1.5 GB
(6.5 M), busy 0.8 GB (4.5 M). The import holds them twice (the custom models
and the custom area index), and the live server holds them beside the graph,
so neither `IMPORT_XMX=16g` nor the live `-Xmx10g` is enough for the UK. The
old tool would have written areas of about the same size (cell edges add 3 to
5% of the vertices), so this was hidden behind the areas step's failure.

Options, for a decision (not made here): simplify the areas harder (1.5 m now;
green and residential could take 5 m without visible change, the 15 m and 25 m
bands less), drop pieces under a size, keep fewer areas (residential is only
a 0.45 multiplier), raise the import heap to 19g with the server stopped
(unproven), and give the live server a larger heap (at least 14g) with a
lighter pre-touch. `prepare.subnetworks.threads` would cut the import's time,
not its memory.

## Is it the same area?

London, old tool against new:

| Area | Without the 1.5 m simplification | As written (simplified) |
| --- | --- | --- |
| green | symmetric difference **0.0 m2** | 0.043% of the area |
| busy | **0.0 m2** | 0.59% (the 15 m band edges move up to 2.9 m) |
| water | 302 m2 (0.0003%), vertices within 1.4 m | 0.13%, up to 2.6 m |
| residential | **0.0 m2** | 0.051% |

Without simplification the new tool computes the old area, cut along cell
edges (water differs by 0.0003%, from buffering clipped lines). The
simplifier then keeps different vertices because the rings are different, so
edges move by up to its tolerance, as they already did between the old
unsimplified and simplified areas.

What a walker gets: London imported twice (old areas, new areas) gives
byte-identical graph files (`edges`, `nodes`, `geometry`, `location_index`,
`edgekv_*`); only `properties` differs, in the import date and the profile
hashes, which cover the areas. Then 120 round trips (12 public parks and
riversides, 3 and 6 km, 5 seeds each) on two servers:

| Comparison | Identical | Same path, other weight | Other path |
| --- | --- | --- | --- |
| old unsimplified vs **new unsimplified** | **120** | 0 | 0 |
| old as shipped vs old unsimplified (the simplifier's own effect) | 32 | 65 | 23 |
| old as shipped vs **new as shipped** | 93 | 20 | 7 |

So the algorithm gives the same routes; the remaining changes are the
simplifier's, and smaller than what the simplifier already did to the old
area.

## Round 2 (2026-10-29): one profile, lighter areas, 4 threads

Decided by the orchestrator: serve only `foot_green_tuned` (`foot_green` and
`foot` removed from the service config), `prepare.subnetworks.threads: 4`, and
lighter areas: green, water and residential simplified at **5 m** with
polygons under **1,000 m2** dropped (busy roads as they were). Both are
options of the areas tool (`--simplify-m`, `--min-m2`; `AREA_SIMPLIFY_M`,
`AREA_MIN_M2` in `build-graph.sh` and `.env`). A polygon is dropped by its
size before the cut to its cell, so a big park never loses the sliver a cell
edge leaves in the next cell. Busy keeps its old 0.000015 degrees (about
1.5 m): its London output is byte-identical to main's.

Measured on the same Mac and GB extract, while other agents used the machine
(load 10 to 29, and a local model holding up to 44 GB of RAM), so wall times
are slower than in round 1; the areas ran two at a time.

### The UK areas

| Area | Pieces | Vertices (round 1) | Prepared heap (round 1) | Time, heap |
| --- | --- | --- | --- | --- |
| green | 814,689 | 14,081,553 (18,721,531) | 3,172 MB (3,941) | 363 s at 5g, 3.3 GB in use |
| busy | 84,468 | 4,508,421 (same) | 773 MB (782) | 163 s at 3g |
| water | 334,556 | 11,726,098 (20,682,376) | 2,313 MB (3,670) | 1,591 s at 8g (GC-bound; 888 s in round 1) |
| residential | 412,401 | 4,978,600 (6,494,499) | 1,200 MB (1,483) | 136 s at 3g |
| **total** | | **35.3 M (50.4 M)** | **7,458 MB (9,890)** | |

The **3 GB target is missed**: 5 m removes a quarter of the green and
residential vertices and 43% of the water's. Most of the rest are small
polygons whose corners are real (a simplified polygon keeps at least 4
points) and the busy band, which was kept as it is. The next lever, 10 m and
2,000 m2: green 11.0 M vertices (2,612 MB), water 8.2 M (1,727 MB),
residential 3.8 M (941 MB), **6,053 MB** in all; without residential,
5,112 MB.

### The UK import (`-Xmx16g`): finishes

66 min (3,937 s), exit 0, **peak resident 16.0 GB, at most 13.1 GB of heap
in use after a collection** (15.4 GB and out of heap in round 1), no full
collection. Reading 3.5 min; the subnetwork step 57 min (3,422 s to find,
148 s to mark) for the one profile, on one thread: GraphHopper 11.1 runs one
subnetwork job per profile, so `threads: 4` changes nothing with one profile
(it stops a second profile from adding its own serial pass). `jstack` shows
the time in JTS's `IndexedPointInAreaLocator` (each edge tested against each
area). Graph: 1.1 GB on disk. Expect about twice the time on the A1.

### Serving the UK: blocked by GraphHopper 11.1, not by the heap

Server `-Xmx14g -Xms6g -XX:+AlwaysPreTouch`: healthy after 40 s, 10.7 GB of
heap in use, 14.8 GB resident. Then:

| Test | Result |
| --- | --- |
| 1 round trip, Trafalgar Square, 2 km (distance 1500), repeated | 27.3 s, 27.5 s |
| 8 at once, the same, `-Xmx14g` | all failed after 22 s: **out of heap**, the server exited |
| 8 at once, the same, `-Xmx32g` (to see what it would take) | all failed after 52 s: out of 32 GB |

Edinburgh Castle and Cardiff Castle were not reached: the server died on the
first batch both times. `jstack` during a request shows why, and
`RequestCost` (a copy of the two steps) reproduces the 27 s off the server.
For **every request** GraphHopper 11.1:

1. calls `CustomModel.toString()` in `CustomModelParser.createWeightingParameters`,
   which writes every area as WKT: a **1 GB string** for the UK, 15.5 s;
2. wraps each area in a new `PreparedPolygon`, whose indexes over all of its
   vertices are built on the first edge test: 12.6 s and about 5 GB.

| Areas | Vertices | Text | Indexes | Per request |
| --- | --- | --- | --- | --- |
| London, 5 m | 0.54 M | 14 MB, 0.2 s | 0.1 s | 0.3 s |
| UK, 5 m (built and imported) | 35.3 M | 1,000 MB, 15.5 s | 12.6 s | **28.1 s** |
| UK, 10 m, 2,000 m2 | 27.6 M | 781 MB, 11.8 s | 9.1 s | 21.0 s |
| UK, 10 m, no residential | 23.8 M | 696 MB, 10.8 s | 7.1 s | 17.9 s |

The cost is linear in the vertices, about 0.8 us each on this Mac (about
twice that on the A1), and each request in flight holds its own copy. To meet
the Worker's 10 s deadline with 8 requests at once on 4 slower cores, the
areas would have to shrink to London size (about 1 M vertices); the busy band
alone is 4.5 M. No setting in the brief gets there, so the levers were not
imported (each UK import costs an hour); their quality is below.

This is also why London requests were slow: 0.3 to 0.6 s of every London
round trip is this work (a London `foot` round trip with no areas took
0.66 s, `foot_green_tuned` 1.40 s).

**Proposed (for a decision, not done here):** test the areas once, at
import, instead of on every request. GraphHopper 11.1 has no setting for it;
options are (a) a small GraphHopper extension (four boolean encoded values set
from the areas while importing, and `in_green` and so on in the model become
those values), run as our own jar; (b) a GraphHopper release that no longer
rebuilds them (master keys its class cache with `createClassKey()`, which drops
step 1, but still builds a `PreparedPolygon` per request); (c) per-region
graphs, each with its own small areas. (a) also cuts the import's 57 min
subnetwork step to minutes.

**Done (2026-10-29): (a), in [`../GH-EV/`](../GH-EV/README.md).** The areas
are encoded values set at import; the server loads no area.

### Is it the same walk? London, 120 round trips

12 public places (Hyde Park, Regent's Park, Victoria Park, Clapham Common,
Hampstead Heath, Greenwich Park, Battersea Park, Wimbledon Common, Tooting
Common, South Bank, Camden Lock, Richmond riverside), targets 3 and 6 km
(the Worker's distance x 0.75), seeds 1 to 5, the Worker's request shape.
Old: main's tool and config (three profiles, 1.5 m, no minimum). Shares from
`packages/core` (`greenShare`; `wayKindShares` from the Worker's
`road_class` mapping), all measured against one fixed green area (old
London green), so only the routes differ.

| New settings | Identical | Same path, other weight | Other path | Green share | Road share |
| --- | --- | --- | --- | --- | --- |
| 5 m, 1,000 m2 (the defaults) | 30 | 36 | 54 | 53.85% -> 53.54% (-0.31 pts) | 23.85% -> 24.40% (+0.55 pts) |
| 10 m, 2,000 m2 (next lever) | 10 | 26 | 84 | 53.85% -> 53.86% (+0.01 pts) | 23.85% -> 23.99% (+0.13 pts) |

Round trips change path at the smallest change in weights (round 1: the
1.5 m simplifier alone changed 23 of 120), so the share columns are the
measure: **no noticeable quality drop** at 5 m, nor at 10 m. Mean length
5.004 km old, 4.968 km at 5 m, 4.942 km at 10 m. London vertices: green
194,270 -> 141,573 (10 m: 109,041), water 117,311 -> 68,017 (48,224),
residential 287,301 -> 215,947 (175,172). One profile does not change the
graph: the London subnetwork step marked the same 18,254 edges.

### Smoke test and production values

The build's smoke server ran at 3g, too small for the UK graph (about 11 GB
before its first request), and its `curl` waited 30 s for a round trip that
takes about 30 s on a fast Mac. `SMOKE_XMX` now defaults to 14g for a UK-sized
extract (read by `update.sh` and passed by compose) and the smoke request
waits up to 5 minutes. `deploy.env.example` has the values: `AREAS_XMX=12g`,
`IMPORT_XMX=16g`, `SMOKE_XMX=14g`, `GH_BUILD_MEM_LIMIT=21g`,
`GH_JAVA_OPTS=-Xmx14g -Xms6g -XX:+AlwaysPreTouch -XX:+ExitOnOutOfMemoryError`,
`GH_MEM_LIMIT=16g`.

## The weekly update (`services/graphhopper/deploy/update.sh`)

- Reads `IMPORT_XMX`, `AREAS_XMX`, `GH_BUILD_MEM_LIMIT`, `GH_MEM_LIMIT`,
  `BUILD_STOPS_SERVER`, `HOST_RESERVE`, `HOST_MEM`, `HEALTH_TIMEOUT` from `.env`
  (the shell wins, as for compose).
- Refuses before touching anything if a heap plus 1 GB does not fit in
  `GH_BUILD_MEM_LIMIT`.
- `BUILD_STOPS_SERVER=auto`: stops GraphHopper for the build when
  `GH_MEM_LIMIT + GH_BUILD_MEM_LIMIT + HOST_RESERVE` is more than the machine
  (14 + 21 + 1 > 23 on the box, so it stops). Caddy stays up and `/health`
  answers 502; the Worker uses openrouteservice.
- Runs the build with the build's own container limit (`GH_MEM_LIMIT` set in
  the shell for `docker compose run` only).
- Starts the server again whatever happens (an `EXIT` trap), rolls back as
  before when the new graph is not healthy, and creates the server for a first
  graph.
- Tested in `pipeline/spikes/graphhopper-service.test.ts` against a fake
  `docker` that records its calls (stop, run with which limit, start, rollback).

`build-graph.sh`'s lock is now `flock` on `/data/.build.flock` (released by the
kernel however the build ends); a container build is always PID 1, so the old
pid file blocked every build after a `docker stop`. An old `.build.lock`
directory is removed when the flock is taken. Without `flock` (macOS) the pid
file carries the host name, and a lock from another host is stale. The test
file runs whichever the machine has: flock on Linux (CI), the pid file on macOS.

## Files

- [`measurements.txt`](measurements.txt): the raw lines behind the tables.
- [`lessons.md`](lessons.md).
