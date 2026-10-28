# GraphHopper service (T3b groundwork)

The self-hosted router behind the Worker's `POST /loops` (SPEC decision 45).
This folder holds the production config and models only. There is **no
Dockerfile, deploy script or hosting yet**: hosting is not chosen (Oracle
Always Free or a small VPS; see `tasks/plan.md`, "Router decision").

| File                            | What it is                                                                                                                                                     |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `config.yml`                    | GraphHopper 11.1 config: profiles `foot_green_tuned` (the Worker's default), `foot_green`, `foot`; the encoded values they need; no access log; quiet logging. |
| `models/foot-green.json`        | Path-preferring dog-walk model. Copy of `pipeline/spikes/graphhopper/foot-green.json`.                                                                         |
| `models/foot-green-tuned.json`  | `foot_green` plus paths by water x 2.2 and housing estates x 0.45. Copy of `pipeline/spikes/graphhopper/foot-green-tuned.json`.                                |
| `areas/` (built, not committed) | `green.geojson`, `busy.geojson`, `water.geojson`, `residential.geojson`: the areas the models refer to (`in_green`, `in_busy`, `in_water`, `in_residential`).  |
| `graph/` (built, not committed) | The imported routing graph.                                                                                                                                    |

A Worker test (`apps/worker/test/loops.test.ts`, "GraphHopper tuning delta")
fails if the two models here drift from the spike's, or if the Worker's
`graphhopper-delta.json` stops being the tuned model's last two rules.

## What the Worker asks for

`POST /route` with `profile: foot_green_tuned`, `algorithm: round_trip`,
`round_trip.points: 4`, `headings: [(seed x 137.5) mod 360]`,
`round_trip.distance` = target x 0.75 (an overshoot of 4/3, docs/evidence/GH-CAL), `ch.disable: true`, and
`details: [road_class, road_environment]`. The server therefore needs:

- **no CH or LM** (flexible mode: `round_trip` and custom models need it);
- the **`road_class` encoded value** (the Worker's way kinds come from it,
  lower case in the response) and `footway`, `hike_rating`, `foot_*`, which
  the models use;
- **no `surface`**: it is not in the graph, and GraphHopper answers 400 for
  a detail it does not have;
- the four custom areas above. The import fails without them.

## Build

You need Java 21, `osmium-tool` (`brew install osmium-tool`) and the 11.1 jar.
The commands below run from the repo root. The first three are
`pipeline/spikes/router-setup.sh` (it checks the jar's pinned SHA-256 and the
extract's published MD5). Its `import` step uses the spike's config, not this
one, so the import is run by hand below.

```sh
export JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home   # macOS; any Java 21 elsewhere
export TOOLS=$PWD/pipeline/out/tools

# 1. The jar (graphhopper-web-11.1.jar) and the OSM extract. A region is a
#    Geofabrik path; its last segment names the files.
zsh pipeline/spikes/router-setup.sh tools
zsh pipeline/spikes/router-setup.sh extract europe/united-kingdom          # UK (London: europe/united-kingdom/england/greater-london)
export REGION=united-kingdom                                               # greater-london for the London dev graph

# 2. The four custom areas -> $TOOLS/gh/areas-$REGION/
PBF=$TOOLS/osm/$REGION-latest.osm.pbf
for kind in green roads water residential; do zsh pipeline/spikes/router-setup.sh $kind $REGION $PBF; done

# 3. Import with this folder's config (from this folder, so models/ resolves).
cd services/graphhopper
$JAVA_HOME/bin/java -Xmx4g -Xms1g \
  -Ddw.graphhopper.datareader.file=$PBF \
  -Ddw.graphhopper.graph.location=$TOOLS/gh/graph-$REGION \
  -Ddw.graphhopper.custom_areas.directory=$TOOLS/gh/areas-$REGION \
  -jar $TOOLS/gh/graphhopper-web-11.1.jar import config.yml
```

`roads` makes the `busy.geojson` area (a 15 m band round trunk to tertiary
roads); `green`, `water` and `residential` make the others.

Measured on the London extract (129 MB, 943,205 nodes, 1,187,400 edges) on an
M-series Mac: the areas take about 3.5 minutes in all (water is the slow one,
170 s), the import 167 s with a 4 GB heap (peak resident set 2.46 GB), and the
graph is 71 MB on disk. **The UK build has not been timed here**; budget more
heap for the import than London's 4 GB (measure it on the first CI run).

## Run

```sh
cd services/graphhopper
$JAVA_HOME/bin/java -Xmx3g -Xms512m \
  -Ddw.graphhopper.datareader.file=$PBF \
  -Ddw.graphhopper.graph.location=$TOOLS/gh/graph-$REGION \
  -Ddw.graphhopper.custom_areas.directory=$TOOLS/gh/areas-$REGION \
  -jar $TOOLS/gh/graphhopper-web-11.1.jar server config.yml
curl -s localhost:8989/health     # OK
curl -s localhost:8989/info       # version 11.1, the three profiles, the bounding box
```

- **Ports.** The API is on 8989 and the admin port on 8990 (both bound to
  `localhost`); override with `-Ddw.server.application_connectors[0].port=...`
  and `-Ddw.server.admin_connectors[0].port=...`.
- **Memory.** Serving the whole UK graph needs about **2.4 GB of RAM** (plan
  for a 3 GB heap and a 4 GB machine). The London graph measured 1.6 GB
  resident after a few requests with `-Xmx3g`: the custom areas are held in
  memory with the graph, so the footprint is more than the 71 MB on disk.
- **A request** takes 0.4 to 1.2 s on London (one round trip, flexible mode),
  and the Worker sends 8 per `/loops` (12 for targets up to 45 minutes, all returned to the client: docs/evidence/C6-C7).
- **Start-up** takes 3 to 4 s on London (the graph is memory-loaded, not
  re-imported).

### Putting it behind the Worker

GraphHopper checks neither TLS nor a token. The Worker only accepts a
`GRAPHHOPPER_URL` that is `https` (or localhost) and sends
`Authorization: Bearer $GRAPHHOPPER_TOKEN` when one is set, so put a reverse
proxy (Caddy or nginx) in front that terminates TLS, rejects any request
without the right bearer token, allows only `POST /route` (and `GET /health`
for monitoring), and does not log request bodies or query strings.

### Privacy: what is logged

The Worker never logs coordinates, and this server must not either. Two
GraphHopper loggers would, so `config.yml` sets both to WARN:

- `com.graphhopper.resources` logs one INFO line per `/route` request (client
  address, user agent, profile, distance);
- `com.graphhopper.http` (`MultiExceptionMapper`) logs rejected requests at
  INFO **with their coordinates and a stack trace**, e.g. "Point 0 is out of
  bounds: 55.9533,-3.1883".

There is no access log (`request_log.appenders: []`). Checked on a real server
with a rejected and a normal request: the INFO config logged both, the WARN
config logged neither and no coordinates (`docs/evidence/GH-WIRE/curl.txt`).
Keep it that way when upgrading: re-check with that test, because logger names
and levels change between releases.

## Weekly rebuild

OpenStreetMap changes daily and Geofabrik replaces its extracts daily, so the
graph is rebuilt **weekly** (CI cron, the same cadence as the dog-pin tiles):

1. Download the new extract and verify its MD5 (`router-setup.sh extract`).
2. Rebuild the four areas and import into a **new** graph directory
   (`graph-<region>-<date>`). Never import over the live graph: an import
   starts by deleting it.
3. Start a second server on the new graph (another port), run
   `pnpm --filter @offlead/pipeline exec tsx spikes/gh-wire-check.ts --gh <new> --worker <worker>`
   against it, and only then switch the proxy to it and stop the old one.
4. Keep the previous graph for one cycle, so a bad week can be rolled back.

The Worker keeps ORS as a fallback, so a restart (3 to 4 s) or a failed
rebuild degrades quality rather than breaking `/loops`.

## Checking the service

`pipeline/spikes/gh-wire-check.ts` posts `/loops` to a running Worker that
points at the server and checks the answer (at least 3 candidates, real path
and road ranges, lengths within +-15% of the target). Its London transcript is
`docs/evidence/GH-WIRE/transcript.txt`.
