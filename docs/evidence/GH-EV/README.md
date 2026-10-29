# GH-EV: the areas as encoded values, set once at import

GraphHopper 11.1 tested the custom areas on every request: it wrote each area
into the request's model as text and built new point-in-polygon indexes for it
(docs/evidence/GH-WEEKLY, "Serving the UK"). A UK round trip took 27 s and 8 at
once ran out of a 32 GB heap; a London one spent 0.3 to 0.6 s of its time on it.
The import paid the same price per edge: its subnetwork step took 57 minutes.

Now the four areas are **boolean encoded values computed once at import**:
`offlead_green`, `offlead_busy`, `offlead_water`, `offlead_residential`. The
model says `offlead_green` where it said `in_green`, and the server loads no
area at all.

Everything below was measured on an M-series Mac (18 cores, macOS, Java 21,
GraphHopper 11.1 pinned by jar.env). The Ampere A1 box is about twice as slow
per core and has 4. Inputs: the Greater London extract (129 MB) and the GB
extract (2,278 MB), both in the main checkout's git-ignored `pipeline/out/`; the
UK areas are round 2's (5 m, 1,000 m2, the defaults), the London ones were built
again by `build-graph.sh` and are byte-identical to round 2's. Nothing from
them is committed. Raw lines: [`measurements.txt`](measurements.txt).

## Live on the Oracle A1 (2026-10-29)

- `update.sh` (server stopped for this first build): image build, then the UK
  build in about an hour on the 4 Arm cores (the water area is most of it; the
  import 393 s, graph 1.2 GB), smoke test, swap, a new container, healthy.
- `check-endpoint.sh`: all seven checks pass (401 without or with a wrong
  token, 404 for every other path, 200 with it).
- Through the production Worker, by grid square, at Hyde Park Corner,
  Edinburgh Castle, Cardiff Castle and Belfast City Hall, 2 km and 3.5 km:
  8 to 12 GraphHopper candidates each, all with way kinds, 0.1 to 0.2 s per
  request (1.1 s for the very first). Server: 6.3 GB in use of its 7.3 GB
  limit (the pre-touched heap keeps it above Oracle's idle threshold), CPU
  near 0 between requests.
- The weekly cron is installed on the VM (Sundays 03:00 UTC, log
  `/opt/offlead/gh-update.log`).

## The extension (`services/graphhopper/ext/OffleadImport.java`)

One Java file, about 440 lines with its comments, on the pinned jar (no fork, no other library).
GraphHopper 11.1 has no setting or plug-in point for a new encoded value: its
`ImportRegistry` and its `postImportOSM()` hook are only reachable from code. So
the file is a small Dropwizard application with one command, `import`, that
reads `config.yml` exactly as the stock one does (the `GraphHopperBundle`, the
`-Ddw.*` overrides) and runs a `GraphHopper` subclass:

- an `ImportRegistry` that knows `offlead_<area>` (a one-bit
  `SimpleBooleanEncodedValue`, no tag parser) and hands every other name to
  GraphHopper's own registry;
- `postImportOSM()`: after GraphHopper's own (which sorts the graph, so the edge
  ids are final) and before the subnetwork step, it reads
  `<offlead.areas.directory>/<area>.geojson` for each `offlead_<area>` in
  `graph.encoded_values`, tests every edge, and stores the answers.

The server is the **stock** jar: `EncodingManager.fromProperties` reads the four
values from the graph like any other (they are GraphHopper's own class), so
`serve.sh` and the smoke server are unchanged apart from dropping
`custom_areas.directory`. The stock import refuses the config
(`Unknown encoded value: offlead_green`), and the new config refuses an old
graph (`'offlead_busy' not available`), so a mix fails at once, not quietly.

**The same rule as `in_<area>`.** GraphHopper 11.1 decides `in_<area>` for an
edge in `CustomWeightingHelper.in`: the box of the edge's two tower nodes
against the area's box, a shortcut for rectangles, then the edge's whole
geometry (pillar nodes included, rounded to 6 decimals) against the area with
JTS's `PreparedPolygon.intersects`. The import calls that same method on every
edge of the finished graph. Only the last step is computed differently, and it
gives the same answer:

- an area is the areas tool's cell pieces in one MultiPolygon. For a line,
  `PreparedPolygon.intersects` is (a) the line's first point is inside or on the
  area, found by counting ray crossings over every ring of the MultiPolygon
  (even-odd, `IndexedPointInAreaLocator`), or (b) a segment of the line meets a
  segment of a ring (`FastSegmentSetIntersectionFinder`);
- the crossings over all rings are the sum of the crossings over each piece, and
  a segment meets a ring of the whole exactly when it meets a ring of one piece.
  So (a) and (b) are computed over the pieces whose box meets the edge's box (a
  0.02 degree grid index), with the same JTS classes (`RayCrossingCounter`,
  `RobustLineIntersector`, or the piece's own JTS indexes for pieces over 64
  points);
- the edges are tested in parallel (one area in memory at a time).

**Checked, not assumed** (`EvCheck`, a scratch tool: GraphHopper's own GeoJSON
reader and `new Polygon(new PreparedPolygon(area))`, the object a request
builds, then `CustomWeightingHelper.in` on every edge against the stored value):

| Graph | Edges | green | busy | water | residential |
| --- | --- | --- | --- | --- | --- |
| London | 1,187,400 | **0** mismatches (120,033 in) | **0** (464,378) | **0** (83,987) | **0** (410,364) |
| UK | 17,505,880 | **0** (2,338,481 in) | **0** (4,704,466) | **0** (1,745,768) | **0** (6,584,204) |

And the rest of the graph did not move (`GraphDiff`: every shared encoded value
in both directions, node coordinates and edge geometry, edge by edge): London
against main's import, and the UK against round 2's UK graph, differ only by the
four new values. The subnetwork marks are equal too (18,254 marked edges in
London, 248,266 in the UK). A UK graph built with 4 threads and 8g has the
same files, byte for byte (all but `properties`, which holds the import date),
as one built with 18 threads and 16g.

## Same routes? London, 120 round trips

Round 2's comparison: 12 public places, targets 3 and 6 km, seeds 1 to 5, the
Worker's request shape; A is main (stock import, `in_<area>`, the areas loaded
by the server), B is this (the same areas as encoded values). Both servers
`-Xmx3g`, run side by side, shares from `packages/core` against one fixed green
area.

| | Identical | Same path, other weight | Other path | Green share | Road share | Mean length |
| --- | --- | --- | --- | --- | --- | --- |
| A main vs B encoded values | **96** | 20 | 4 | 53.39% -> 53.46% (+0.07 pts) | 24.40% -> 24.29% (-0.11 pts) | 4.968 -> 4.964 km |

So near-identical, not identical, and the reason is known. Every real edge has
the same flags (above), so a difference can only come from an edge that exists
in one request only: GraphHopper splits the edges under the snapped start and
round-trip waypoints into **virtual edges**, each a part of its edge. Per
request, `in_<area>` tested the part; an encoded value is the whole edge's. An
edge that crosses into the 15 m busy band only near one end is "busy" as a
whole, while the part on the other side of a waypoint is not. `whydiff` (the
weight of every edge of both answers) finds the differing weights only on such
parts; for example Tooting Common 6 km seed 1 differs on one 64 m piece of edge
736510: the request split the edge at path point 229, inside its second
segment (between its pillar node and its far tower node). The edge's first
segment meets the busy band and its second does not (`EdgeInfo`: busy `10` per
segment, true for the whole edge), so per request the piece was not busy, and
as an encoded value it is. The weights differ by the model's own factors, in
both directions (x 2.85 is busy's 0.35, x 2.2 residential's 0.45 or water's
2.2). A round trip changes path at the smallest
change in weight (round 1: the 1.5 m simplifier alone changed 23 of 120), and
4 of 120 did; the share columns show no change a walker would notice.

## Speed and memory

### London (`-Xmx3g`, the Worker's request, Trafalgar Square, both servers side by side)

| | Area-based (main) | Encoded values |
| --- | --- | --- |
| Import | 112 s (subnetwork step 99 s) | **10 s** (areas 0.8 s, subnetwork step 0.7 s) |
| One round trip, 2 km | 0.54 s | **under 0.01 s** |
| 8 at once, 2 km (all done) | 0.82 to 0.90 s | **0.01 s** |
| 12 at once, 2 km | 1.06 to 1.16 s | **0.01 s** |
| One round trip, 3 km / 8 at once | 0.65 s / 1.0 to 2.0 s | **0.01 s / 0.01 to 0.02 s** |
| Heap after a full collection | 206 MB | **162 MB** |
| Most heap in use after a collection (under load) | 1,678 MB | **173 MB** |
| Resident | 2,344 MB | **630 MB** |

The whole `build-graph.sh` for London (download, four areas, import, smoke
test, swap) takes 30 to 36 s.

### The UK (GB extract, round 2's areas: 35.3 M points)

**Import** (`OffleadImport`; round 2: the stock import with the areas):

| | Round 2 (`-Xmx16g`) | Encoded values |
| --- | --- | --- |
| Wall time | 66 min (3,937 s) | **2.1 to 3.1 min** (126 to 183 s, the machine shared with other jobs) |
| Read the extract | 3.5 min | 1.5 to 2 min (the same code) |
| The areas | (tested per edge in the subnetwork step) | **27 s** on 18 threads, **23 to 39 s** on 4 (`-XX:ActiveProcessorCount=4`) |
| Subnetwork step | 3,570 s (find 3,422, mark 148) | **7 to 12 s** (find 7 to 12, mark under 0.3) |
| Heap | 13.1 GB in use at most, 16.0 GB resident | at `-Xmx8g`: **5.1 GB** in use at most, 7.9 GB resident, no full collection; `-Xmx6g` no full collection; `-Xmx5g` finishes with 4 full collections |

The subnetwork step is fast because it no longer tests areas: it reads one bit
per edge. GraphHopper runs one subnetwork job per profile, on one thread, and
with one profile there is nothing left to split, so it was not touched.

**Serving** (stock jar, the box's options: `-Xmx6g -Xms6g -XX:+AlwaysPreTouch`):

| | Round 2 (`-Xmx14g`) | Encoded values |
| --- | --- | --- |
| Start to a healthy `/health` | 38 s | **1 s** |
| Heap after a full collection | about 10.7 GB in use at rest | **1.19 GB** |
| Most heap in use after a collection, all the tests below | out of 14g, and of 32g | **1.57 GB** |
| Resident | 14.8 GB | 6.5 GB (the pre-touched 6 GB heap) |
| One round trip, Trafalgar Square, 2 km | 27.3 s | **0.01 to 0.02 s** |
| 8 at once | out of heap after 22 s | **0.01 to 0.03 s** |

Every place and size, one at a time (5 requests), then 3 batches of 8 and of 12
sent at once; the time is the batch's (what the Worker waits for), none failed:

| From | Target | 1 at a time | 8 at once | 12 at once |
| --- | --- | --- | --- | --- |
| Trafalgar Square | 2 km | 0.01 to 0.08 s (the first one warms up) | 0.02 s | 0.01 to 0.02 s |
| Trafalgar Square | 3 km | 0.01 to 0.02 s | 0.01 to 0.03 s | 0.01 to 0.02 s |
| Edinburgh Castle | 2 km | 0.01 to 0.02 s | 0.01 s | 0.01 s |
| Edinburgh Castle | 3 km | 0.00 to 0.02 s | 0.01 s | 0.01 s |
| Cardiff Castle | 2 km | 0.01 to 0.02 s | 0.01 s | 0.01 s |
| Cardiff Castle | 3 km | 0.00 to 0.02 s | 0.01 s | 0.01 s |
| Trafalgar Square | 6 km / 12 km | 0.01 / 0.02 s | | 0.01 to 0.03 / 0.03 s |
| Edinburgh Castle | 12 km | 0.01 to 0.02 s | | 0.01 to 0.02 s |

Production needs 8 to 12 round trips within about 7 s on 4 Arm cores; a batch
of 12 takes 0.03 s here, so even at ten times this (A1 cores, 4 of them, some
GC) it is far inside. A round trip is now a few thousand node visits; the
per-request area work was all of the old cost.

**A heap below 4g doubles the graph.** GraphHopper keeps the graph in 1 MB
arrays. G1 makes 2 MB regions for any heap up to 4g, and an array of half a
region or more gets regions of its own, so each 1 MB array takes 2 MB: the UK
graph held **2.35 GB** at `-Xmx3g` (5 full collections, at most 3,065 MB in use)
against **1.19 GB** with `-XX:G1HeapRegionSize=4m` (at most 1,669 MB, the same
requests). `serve.sh`'s default options, the smoke server and the import now
set 4 MB regions; the box's 6g heap gets them anyway, and its `GH_JAVA_OPTS`
says so.

### The build end to end

`build-graph.sh` on the GB extract (a `file://` copy with its md5), as the image
runs it (both tools as compiled classes) and with its UK defaults (areas 12g,
import 8g, smoke server 3g): **18.4 minutes** in all, exit 0. Green 164 s, busy
47 s, water 636 s, residential 43 s, the import 111 s (the areas as encoded
values 15 s of it, the subnetwork step 7 s), then the smoke test passed and the
release was linked. The most memory any step used was the water step's: 12.5 GiB
resident at `-Xmx12g`, inside the 14g build limit. Its four areas are
byte-identical to round 2's and its graph to the import measured above. On the
A1 expect about twice the time, almost all of it the water area.

## Production (Oracle A1, 4 OCPU, 23 GB usable)

`deploy/deploy.env.example` holds them:

| Setting | Value | Why |
| --- | --- | --- |
| `GH_JAVA_OPTS` | `-Xmx6g -Xms6g -XX:+AlwaysPreTouch -XX:G1HeapRegionSize=4m -XX:+ExitOnOutOfMemoryError` | The UK needs at most 1.7 GB; the pre-touched 6 GB keeps the VM over Oracle's 20% idle line (6.5 GB of 24). |
| `GH_MEM_LIMIT` | `7500m` | 6.5 GB resident measured, plus room. |
| `AREAS_XMX` | `12g` | Unchanged: the water step (finishes in 8g, slowly). |
| `IMPORT_XMX` | `8g` | 5.1 GB in use at most, no full collection (round 2: 16g). |
| `SMOKE_XMX` | `3g` | 1.7 GB with 4 MB regions (round 2: 14g). |
| `GH_BUILD_MEM_LIMIT` | `14g` | The areas' 12g plus room (round 2: 21g). |
| `BUILD_STOPS_SERVER` | `auto` | 7.5 + 14 + 1 = 22.5 GB fits the box, so the server **keeps serving during the weekly build** (round 2 stopped it: 16 + 21 + 1). If the box's MemTotal reads under 22.5 GB, `update.sh` stops it as before. |

`deploy/update.sh` now starts the server as a new container from the current
image (`docker compose up -d --force-recreate graphhopper`) instead of
restarting the old one: the image that built a graph is the one that can read
it. Its defaults for unset heaps follow (8g import, 3g smoke server).

**Deploy steps on the box** (the first build with this image; after that the
weekly cron line is unchanged):

```sh
cd /opt/offlead && git pull
cd services/graphhopper/deploy
# .env: GH_JAVA_OPTS, GH_MEM_LIMIT, IMPORT_XMX, SMOKE_XMX, GH_BUILD_MEM_LIMIT as above (AREAS_XMX stays 12g)
docker compose build                 # compiles the areas tool and OffleadImport in the image (arm64)
BUILD_STOPS_SERVER=1 ./update.sh     # this once: stop the old server (it still has the old, larger heap),
                                     # build the UK graph with the new image, then a new container serves it
docker compose up -d                 # Caddy (already up: no change)
../check-endpoint.sh https://$GH_DOMAIN "$GRAPHHOPPER_TOKEN"
docker stats --no-stream             # the server about 6.5 GB, nothing near its limit
```

From the next week on, `update.sh` (the cron line) keeps the server up during
the build. If this first build fails, `update.sh` starts the old container
again on the old graph (the old image can read it), as before. Do not run
`docker compose up -d` between `docker compose build` and `update.sh`: it would
recreate the server from the new image on the old graph, which the new model
cannot read (it exits; Caddy answers 502 and the Worker uses openrouteservice).
For the same reason `update.sh`'s rollback cannot go back past this change with
the new image: to return to the old graph, `git checkout` the previous commit,
`docker compose build`, `docker compose run --rm graphhopper build-graph
--rollback` and `docker compose up -d --force-recreate graphhopper`.

## The Worker

`graphhopper-delta.json` (sent only when `GRAPHHOPPER_CUSTOM_MODEL=true`, off)
now says `offlead_water` and `offlead_residential`: as a per-request model it
names encoded values the graph has, never areas (a request naming `in_water`
would fail on this server, which has none). Checked on the London server: a
round trip with the delta answers 200 in 0.03 s. The "GraphHopper tuning delta"
test compares the service's model and the delta with the spike's, reading the
spike's `in_<area>` as `offlead_<area>`, and fails if `in_` is left in either.
The spike copies (`pipeline/spikes/graphhopper/`) keep `in_<area>`: the spike
runs stock GraphHopper with custom areas.

## Not done here

- **No Docker on this Mac**: the image was not built. The Dockerfile's new
  step is the same `javac -cp graphhopper-web.jar` as the areas tool's;
  it was run by hand, and `build-graph.sh` was run in the image's layout
  (compiled classes in `areas-classes/` and `import-classes/`) on London and
  the UK. The orchestrator builds the image on the server.
- The UK route quality was not compared again: the UK flags equal
  `in_<area>` on every edge, so only virtual edges can differ, as in London.

## Files

- `services/graphhopper/ext/OffleadImport.java`: the import.
- `services/graphhopper/{config.yml,models/foot-green-tuned.json,build-graph.sh,serve.sh,Dockerfile,deploy/}`.
- [`measurements.txt`](measurements.txt): the raw lines behind the tables.
- [`lessons.md`](lessons.md).
