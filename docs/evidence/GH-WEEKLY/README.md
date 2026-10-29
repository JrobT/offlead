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
