# GraphHopper service (T3b)

The self-hosted router behind the Worker's `POST /loops` (SPEC decision 45).
This folder is everything that runs it. **The host is chosen: Oracle Cloud
Infrastructure, Always Free tier, region UK London (`uk-london-1`), since
2026-10-29 (SPEC decision 69).** It is one Ampere A1 VM (4 OCPU, 24 GB, 100 GB
disk, Ubuntu 22.04) running `deploy/docker-compose.yml`. "Deploy" below keeps
the guide for Oracle (A) and for the paid-VPS alternative (B), which both start
from the same image. The sections after this table that talk about "the host"
apply to Oracle now.

- [Oracle: the chosen host](#oracle-the-chosen-host-2026-10-29-decision-69)
  has the hostname approach, the guardrails and how to move to your own domain.

| File                           | What it is                                                                                                                                                                                                                                                                     |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Dockerfile`                   | Multi-arch (amd64 and arm64) image: Java 21, the pinned jar, the config, the models, `osmium`. No graph inside.                                                                                                                                                                |
| `jar.env`                      | The one place the jar is pinned (version, SHA-256, URL). A pipeline test keeps it equal to `pipeline/spikes/router-setup.sh`.                                                                                                                                                  |
| `build-graph.sh`               | The weekly UK build: download, build the six areas, import, smoke-test, swap atomically, restart, roll back on failure.                                                                                                                                                        |
| `serve.sh`, `entrypoint.sh`    | Run the server on the current graph; the image entrypoint (`serve` or `build-graph`).                                                                                                                                                                                          |
| `releases.sh`                  | The releases under `/data`: swap, last good, rollback (to the last good release, only on code with the same fingerprint), prune. Sourced by `build-graph.sh`.                                                                                                                  |
| `common.sh`                    | Shared shell helpers (Java check, jar download and checksum, health wait).                                                                                                                                                                                                     |
| `deploy/docker-compose.yml`    | GraphHopper plus a Caddy proxy (TLS and the token). Only the proxy publishes ports.                                                                                                                                                                                            |
| `deploy/Caddyfile`             | The private endpoint: bearer token on `POST /route`, `GET /health` open, everything else 404, no access log.                                                                                                                                                                   |
| `deploy/update.sh`             | The weekly update for compose: build (stopping the server first if both do not fit in memory), restart, wait healthy, then record it as the last good release, or roll back to the last good one (with the previous image too, after an image change).                         |
| `deploy/deploy.env.example`    | The settings the compose file and `update.sh` need (domain, token, the server's and the build's memory). Copy to `.env`; never commit it.                                                                                                                                      |
| `check-endpoint.sh`            | Proves a deployed endpoint is private (401 without the token, 404 for other paths, 200 round trip with it).                                                                                                                                                                    |
| `config.yml`                   | GraphHopper 11.1 config: one profile, `foot_green_tuned` (the Worker's only one; `foot_green` and `foot` were dropped for the UK import); the areas as encoded values; quiet logging; no access log.                                                                           |
| `models/foot-green-tuned.json` | `foot_green` plus paths by water x 2.2 and housing estates x 0.45. The spike's `pipeline/spikes/graphhopper/foot-green-tuned.json`, with `in_<area>` written `offlead_<area>`.                                                                                                 |
| `ext/OffleadImport.java`       | Our import (GraphHopper's, on the pinned jar): sets the encoded values `offlead_green`, `offlead_busy`, `offlead_water`, `offlead_residential`, `offlead_livestock`, `offlead_meet` from the areas, once, and `offlead_lit` / `offlead_unlit` from each way's `lit` tag (T39). |

A Worker test (`apps/worker/test/loops.test.ts`, "GraphHopper tuning delta")
fails if the model here drifts from the spike's (read with `in_<area>` as
`offlead_<area>`), or if the Worker's `graphhopper-delta.json` stops being the
tuned model's last two rules.
`pipeline/spikes/graphhopper-service.test.ts` fails if the jar pin, the UK
extract URL, the osmium filters, the Docker context or the proxy's privacy
rules drift.

## What the Worker asks for

`POST /route` with `profile: foot_green_tuned`, `algorithm: round_trip`,
`round_trip.points: 4`, `headings: [(seed x 137.5) mod 360]`,
`round_trip.distance` = target x 0.75 (an overshoot of 4/3, docs/evidence/GH-CAL), `ch.disable: true`,
`details: [road_class, road_environment, offlead_livestock]`, and a per-request
`custom_model` with the ferry rule plus the rules of any loop options the app
asked for (T39, `apps/worker/src/router/graphhopper-modes.json`). The server
therefore needs:

- **no CH or LM** (flexible mode: `round_trip` and custom models need it);
- the **`road_class` encoded value** (the Worker's way kinds come from it,
  lower case in the response) and `footway`, `hike_rating`, `foot_*`, which
  the models use;
- **`surface`** (GraphHopper's own value, registered in `graph.encoded_values`
  since T39) for "paved where possible";
- **every value a request names**: GraphHopper answers 400 for a detail or a
  model expression the graph does not have, so a graph built before T39 cannot
  serve a T39 Worker (deploy order below);
- the six areas (`green`, `busy`, `water`, `residential`, and since T39
  `livestock`: landuse=farmland and meadow=pasture, read back only as a path
  detail for the loop's livestock notice; `meet`: dog parks, playgrounds and
  schools, points included, with a 25 m band, for "fewer likely meeting points"),
  **as encoded values in the graph** (`offlead_green` ...), and `offlead_lit` /
  `offlead_unlit` from each way's `lit` tag (an untagged way is neither: most
  lit streets are not tagged, docs/evidence/T39). `ext/OffleadImport.java` sets
  them once, at import, from the areas' GeoJSON files; the import fails without
  the files, and the server never loads an area. GraphHopper 11.1's own custom
  areas (`in_green`, `custom_areas.directory`) are not used: it writes every area
  into each request's model as text and rebuilds its indexes, 27 s per UK round
  trip (docs/evidence/GH-WEEKLY). An edge is in an area by GraphHopper's own
  rule, so the values equal what `in_<area>` gave on every edge
  (docs/evidence/GH-EV).

## Loop options (T39)

The app's loop options reach this server as rules in the request's
`custom_model`, after the ferry rule; GraphHopper multiplies them into the
profile's. They live in the Worker (`apps/worker/src/router/graphhopper-modes.json`),
and a Worker test checks that every value they name is in `graph.encoded_values`.

| Option                      | Rules (priority factors)                                                                                              | Measured on London (docs/evidence/T39)                                                                   |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Well-lit                    | `offlead_lit` x 1.8, else `offlead_unlit` x 0.15 (untagged unchanged)                                                 | lit 21% to 29% of the length, mapped unlit 28% to 10%                                                    |
| Paved where possible        | ground, dirt, grass, sand, unpaved, other x 0.25; gravel, compacted x 0.7; untagged path, track or bridleway x 0.4    | unpaved 26% to 16%                                                                                       |
| Hot day                     | `offlead_green` x 2.5 (the app also counts green for 1.5 times as much and lifts loops with water about every 1.5 km) | green 70.3% to 71.4%: a round trip's shape is mostly its waypoints, so the app's ranking does most of it |
| Fewer likely meeting points | `offlead_meet` x 0.15, tertiary and bigger roads x 0.5, `offlead_busy` x 0.6, paths (not pavements) x 1.3             | near a dog park, playground or school 5.1% to 1.7%                                                       |

No rule is a 0, so no way is forbidden. Lit and quiet loops run about 10%
longer for the same request; the app's top-ups re-centre the length (decision 70).
`offlead_livestock` is not routed on: the Worker asks for it as a path detail
and the app shows advice on a loop with 100 m or more of farmland or pasture.

**Deploy order.** A request that names `offlead_lit`, `surface` or the
`offlead_livestock` detail gets a 400 from a graph built before T39, so the
Worker sends them only when `GRAPHHOPPER_LOOP_OPTIONS = "on"`. Until then it
sends the pre-T39 request, and loops asked with options carry `modesIgnored`
(the app says the options were not applied). So the Worker and the web app may
go at any time; build the new graph, check it serves, then set
`GRAPHHOPPER_LOOP_OPTIONS = "on"` in the Worker's production vars and deploy
the Worker (the old Worker works on the new graph too).

## Packaging

```sh
# from the repo root; the context is the repo so the areas tool is included
docker build -f services/graphhopper/Dockerfile -t offlead-graphhopper .
```

- **What is in it:** Temurin 21 JRE (Ubuntu 22.04), `graphhopper-web-11.1.jar`
  (downloaded in the build and **checked against the pinned SHA-256**; the
  build fails on a mismatch), `config.yml`, `models/`, the areas tool compiled
  from `pipeline/spikes/graphhopper/areas.java`, our import compiled from
  `ext/OffleadImport.java` (classes beside the jar, main class `OffleadImport`),
  `osmium-tool` and the scripts. The server is the stock jar.
  Runs as a non-root user; `/data` is the only writable place (a volume).
- **Where the graph is:** `/data/current` is a link to
  `/data/releases/<UTC stamp>/{graph,areas}`. The image has none; the first
  `build-graph` makes it. `/data/last-good` names the release a server was
  last healthy on (below, "Rollback").
- **Ports:** the API listens on 8989 inside the container (`0.0.0.0`, so the
  proxy can reach it) and the admin port 8990 stays on the loopback. **Never
  publish 8989**: GraphHopper has no TLS and no token.
- **Health:** `HEALTHCHECK` calls `/health`. The container exits on an
  out-of-memory error so `restart: unless-stopped` brings it back.
- **Base images** are pinned by version. Pin by digest as well after the first
  pull (`docker buildx imagetools inspect eclipse-temurin:21.0.12_8-jre-jammy`),
  and bump them when Temurin ships a security update.
- **Not built here:** the build machine had no Docker, so the image was not
  built or run in this task. Its pieces were each run (`docs/evidence/T3b/`): the
  jar download and pin, the areas tool compiled to classes, and the scripts in
  the image's directory layout, on Java 21. The first `docker build` is the first
  time the Dockerfile itself runs; fix anything it shows and note it in the lessons.
  The import's step (`javac` of `ext/OffleadImport.java` against the jar) was
  likewise run by hand, and `build-graph.sh` ran on London and the UK with both
  tools as compiled classes (docs/evidence/GH-EV).

### Memory and disk

The JVM heap holds the whole graph (`graph.dataaccess.default_type: RAM_STORE`),
so RAM, not disk, is the limit. The areas are in the graph as encoded values:
the server loads none (until 2026-10-29 it held them too, and rebuilt them for
every request). Measured on an M-series Mac, about twice as fast per core as
the A1 (docs/evidence/GH-EV, unless noted).

| What                     | Setting                                                                                            | Measured                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------ | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Serving Greater London   | `GH_XMX=3g`                                                                                        | Graph 72 MB on disk; 0.16 GB of heap after a full collection, at most 0.17 GB in use with 12 round trips at once; 630 MB resident. A round trip takes under 10 ms, 12 at once 10 ms in all (0.54 s and 1.1 s when GraphHopper tested the areas per request).                                                                                                                                                                                                                                                                                                                                                    |
| Serving the UK           | `GH_JAVA_OPTS=-Xmx6g -Xms6g -XX:+AlwaysPreTouch -XX:G1HeapRegionSize=4m ...`, `GH_MEM_LIMIT=7500m` | Healthy 1 s after a start. 1.2 GB of heap after a full collection, at most 1.6 GB in use; 6.5 GB resident (the pre-touched heap, for Oracle's idle rule). A 2 or 3 km round trip from Trafalgar Square, Edinburgh Castle or Cardiff Castle takes 10 to 20 ms, 8 or 12 at once 10 to 30 ms in all (with the areas tested per request: 27 s, and 8 at once ran out of 32g). `GH_XMX=3g` serves it too. Since T39 (docs/evidence/T39): 1,231 MB after a full collection (+16 MB), at most 1,585 MB in use (+18 MB) with all four loop options on; the same 6.5 GB resident; 12 at once with the options in 0.01 s. |
| Importing Greater London | `IMPORT_XMX=3g`                                                                                    | 10 s (112 s when the subnetwork step tested the areas), 1.7 GB resident.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| UK areas                 | `AREAS_XMX=12g`                                                                                    | Green 164 s, busy 47 s, water 636 s, residential 43 s at 12g on a quiet Mac (water 27 min at 8g, GC-bound; docs/evidence/GH-WEEKLY). 35.3 M vertices; the water step peaks at 12.5 GiB resident. The whole `build-graph.sh` for the UK: 18.4 min. T39 adds livestock (5.8 M vertices, 54 s, 4.3 GB resident) and meet (0.9 M, 6 s, 1.3 GB); water stays the largest step.                                                                                                                                                                                                                                       |
| Importing the UK         | `IMPORT_XMX=8g`                                                                                    | 2 to 3 min (66 min with the areas tested per edge): reading the extract 1.5 to 2 min, the areas as encoded values 27 s on 18 threads (23 to 39 s on 4), the subnetwork step 7 to 12 s (57 min). At most 5.1 GB of heap in use, 7.9 GB resident; 5g also finishes, with full collections. Expect about twice the time on the A1. Since T39: at most 6.4 GB of heap in use at 8g (6.0 GB before, measured the same way; no full collection), 7.9 GB resident; the six areas as encoded values 19 s.                                                                                                               |
| The smoke server         | `SMOKE_XMX=3g`                                                                                     | The UK graph's 1.2 GB (1.7 GB at most); one round trip in well under a second (the smoke test waits up to 2 minutes).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| The build's container    | `GH_BUILD_MEM_LIMIT=14g`                                                                           | Areas, import and the smoke server run one after another: the areas' 12g plus room. With the live server's 7.5g, 7.5 + 14 + 1 = 22.5 GB fits the box's 23, so `update.sh` keeps the server up during the build (`BUILD_STOPS_SERVER=auto`).                                                                                                                                                                                                                                                                                                                                                                     |
| Disk for a UK build      | `MIN_FREE_GB=20`                                                                                   | Extract 2.3 GB, GeoJSON exports up to 1.3 GB each (deleted after each area), the areas 1.0 GB, the graph 1.1 GB, and the last good release kept for a rollback.                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

**4 MB heap regions.** GraphHopper keeps the graph in 1 MB arrays, and G1
gives an array of half a region or more regions of its own; up to a 4g heap the
regions are 2 MB, so the graph takes twice its size (the UK: 2.35 GB of heap at
`-Xmx3g`, 1.19 GB with 4 MB regions). `serve.sh`'s default options, the import
and the smoke server set `-XX:G1HeapRegionSize=4m`; keep it in `GH_JAVA_OPTS`.

**How the UK got here.** The first UK build (2026-10-29) ran out of heap in the
areas step; the areas tool now streams its input and builds each area a 0.02
degree cell at a time (docs/evidence/GH-WEEKLY). With one profile and lighter
areas the UK import then finished in 16g (66 min), but the server could not
serve the UK: GraphHopper 11.1 wrote every area into each request's model as
text and rebuilt its point-in-polygon indexes, 27 s and several GB per round
trip ("Serving the UK" there). Since then the areas are encoded values set once
at import (`ext/OffleadImport.java`, docs/evidence/GH-EV): an edge gets the same
answer as `in_<area>` gave it (checked on every UK edge), and the import, the
server's heap and its latency are the figures above.

On the 24 GB box the live server (7.5 GB) and the build (14 GB) now fit
together, so the weekly update builds while GraphHopper keeps serving and then
restarts it on the new graph; a failed build leaves it untouched. If the box's
memory reads lower, or the limits are raised, `update.sh` stops GraphHopper
for the build and starts it again afterwards (the Worker uses openrouteservice
meanwhile). Measure each real run on the host with `/usr/bin/time -v` or
`docker stats` and adjust `.env`.

## The weekly graph build

`build-graph.sh` (run as `docker run --rm -v gh-data:/data offlead-graphhopper build-graph`,
or `services/graphhopper/build-graph.sh` on a host with Java 21 and
`osmium-tool`). Geofabrik replaces its extracts daily, so the build runs
**weekly** (the same cadence as the dog-pin tiles).

1. **Download** the UK extract (`pipeline/regions.json` "gb") and check its
   published `.md5`. `--region europe/united-kingdom/england/greater-london`
   builds a small region for tests.
2. **Build the six areas** into `releases/<stamp>.building/areas` (the same
   osmium filters as `pipeline/spikes/router-setup.sh`), exported as GeoJSON
   lines and built a grid cell at a time, so memory stays well under 8 GB for
   the UK. Green, water and residential are simplified at 5 m and lose
   polygons under 1,000 m2 (`AREA_SIMPLIFY_M`, `AREA_MIN_M2`); busy roads keep
   about 1.5 m.
3. **Import** into `releases/<stamp>.building/graph` with our import
   (`ext/OffleadImport.java`), which reads the extract as GraphHopper does and
   then tests every edge against every area once, in parallel, and stores the
   answers as the encoded values `offlead_green` ... (the areas are kept in the
   release for checks; nothing reads them afterwards). It never touches the
   live graph: an import deletes its target first.
4. **Smoke-test**: start a second server on the new graph (port 18989; change
   it with `SMOKE_PORT`), ask for one round trip in the Worker's own request
   shape from a fixed public landmark (Trafalgar Square, inside the UK and
   London extracts; set `SMOKE_POINT` for other regions), and stop it.
5. **Swap**: rename to `releases/<stamp>`, then replace the `current` link with
   `rename(2)`, so a server starting at any moment sees the old graph or the new
   one, never half of one.
   The release records in `built-by` the fingerprint of the code that built it.
6. **Restart and check** when `RESTART_CMD` and `HEALTH_URL` are set: run the
   command, poll `/health`, then **mark it good**, or **roll back** if it never
   answers. (`deploy/update.sh` does the same for compose; without
   `RESTART_CMD`, restart by hand and run `build-graph.sh --mark-good` once
   `/health` answers.)
7. **Prune**: `current` and the last good release always stay, whatever their
   age; then the newest others (never one marked `FAILED`) up to
   `KEEP_RELEASES` in all (default 2).

### Rollback: the last good release

- **Last good.** After a healthy start, `build-graph.sh --mark-good` writes
  `/data/last-good`: the current release and the **code fingerprint** of the
  server that was healthy on it. `deploy/update.sh` runs it inside the live
  container, both before an update (when the server is healthy then) and after
  a healthy one.
- **The fingerprint** (`releases.sh`) is a hash of what a graph and the server
  reading it must agree on: the pinned jar (`jar.env`), `config.yml`, the
  models and our import. A graph may not load on code with another one (the
  encoded values, docs/evidence/GH-EV). Script changes don't change it.
- **`build-graph.sh --rollback`** points `current` at the last good release and
  **deletes the failed one**. Exit 3: nothing to roll back to (no last good
  release, as after an unhealthy first graph, or it is the current one); the
  current release stays and is marked `FAILED`, so it is pruned once a good one
  replaces it. Exit 4: **refused**, because the last good release was served by
  code with another fingerprint than this image's.
- **After an image change** (`docker compose build` with a new jar, config,
  model or import), a refused rollback is not the end: `update.sh` noted the
  image the server ran before the update, and if it is still there it tags it
  as the service's image again (`offlead-graphhopper:11.1`), keeps the new one
  as `offlead-graphhopper-failed`, rolls back with it and starts the server on
  the old pair. Every such line in the log starts with `!!!`. If the old image
  is gone, the server stays on the new release, unhealthy, and the recovery is
  by hand (docs/runbook.md, "GraphHopper on Oracle").

A failed build leaves the live graph alone and removes its own half-built
directory (the import log is kept as `last-failed-import.log`). A lock stops
two builds at once: `flock` on `/data/.build.flock`, which the kernel releases
however a build ends (a pid file could not tell a killed container build from a
live one: both are PID 1). The script prints stages and sizes, never a request or a
coordinate other than the fixed smoke point.

A running server keeps its graph in RAM, so a new release is used from the next
restart (about 1 s for the UK graph on a Mac, from start to a healthy `/health`).
In that gap `/health` fails and the Worker falls back to ORS. `deploy/update.sh`
restarts with a new container from the current image: the image that built the
graph is the one that serves it (an older image's model cannot read the new
encoded values).

### Scheduling it (no CI file here)

Simplest is a timer on the host, which needs no secrets in GitHub:

```cron
# Sundays 03:00 UTC (Geofabrik has the day's extract by then). The VM's clock is
# UTC (check with timedatectl). flock skips a run while the last one still runs.
0 3 * * 0  cd /opt/offlead/services/graphhopper/deploy && flock -n /tmp/gh-update.lock ./update.sh >> /opt/offlead/gh-update.log 2>&1
```

`update.sh` reads its memory settings from `deploy/.env` (`deploy.env.example`
has the values for the 24 GB box), stops GraphHopper during the build when the
server and the build do not fit together, and always starts it again. With the
values for the box (server 7.5 GB, build 14 GB) they fit, so the server keeps
serving while the build runs (18 minutes for the UK on a Mac, so expect about
40 on the A1, almost all of it the water area) and is only restarted on the new
graph at the end.

**Proposal for the founder (a CI edit is ask-first, so it is not added):** a
workflow that runs the same command over SSH, for a log and a failure email in
GitHub. It needs two repository secrets, `GH_HOST` and `GH_SSH_KEY` (a key that
may only run `update.sh`, set with `command="..."` in `authorized_keys`).

```yaml
name: graphhopper-weekly-graph
on:
  schedule: [{ cron: '0 3 * * 0' }]
  workflow_dispatch:
jobs:
  update:
    runs-on: ubuntu-latest
    timeout-minutes: 120
    steps:
      - name: Run the update on the GraphHopper host
        run: |
          install -m 600 /dev/null key && printf '%s\n' "$GH_SSH_KEY" > key
          ssh -i key -o StrictHostKeyChecking=accept-new "deploy@$GH_HOST" ./update.sh
        env:
          GH_HOST: ${{ secrets.GH_HOST }}
          GH_SSH_KEY: ${{ secrets.GH_SSH_KEY }}
```

(Building the graph on the runner instead would need the graph moved to the
host, about 1 GB a week, and R2 must not be used for it: the R2 spend rules in
`tasks/plan.md` apply.)

## The private endpoint

GraphHopper checks neither TLS nor a token, so it is never exposed itself.

**The Worker.** `GRAPHHOPPER_URL` (must be `https`, or localhost) and the
optional secret `GRAPHHOPPER_TOKEN`: when set, every GraphHopper call (loops) carries `Authorization: Bearer <token>` (whitespace around the
secret is trimmed; a blank one sends no header). ORS keeps its own key in its
own header and never sees this token. Set both as Worker secrets
(`wrangler secret put GRAPHHOPPER_URL`, `GRAPHHOPPER_TOKEN`; the URL is a
secret because it names the server). Tests: `apps/worker/test/graphhopper-private.test.ts`
and the GraphHopper cases in `loops.test.ts`.

**The server side** is `deploy/Caddyfile` in front of the container:

| Request                       | Answer                                           |
| ----------------------------- | ------------------------------------------------ |
| `POST /route` with the token  | proxied to GraphHopper (body capped at 64 KB)    |
| `POST /route`, no/wrong token | `401`                                            |
| `GET /health`                 | proxied (it only says `OK`), for a monitor       |
| anything else                 | `404` (`/info`, `/`, `/maps`, the admin port...) |

TLS is Let's Encrypt for `GH_DOMAIN`: today the `<ip>.sslip.io` name (see
"Oracle: the chosen host"), later a name on our own domain. The `Authorization` header is not passed
on. There is no access log. Together with `config.yml` (both loggers that would
hold coordinates at WARN, no request log) nothing the Worker sends is stored.

**Check it after every deploy** (this is the only test of the Caddyfile: no
Caddy or Docker was available to run it in this task):

```sh
services/graphhopper/check-endpoint.sh https://gh.example.com "$GRAPHHOPPER_TOKEN"
```

**Generate and rotate the token** with `openssl rand -hex 32` (hex only: the
proxy compares the header as plain text). To rotate: put the new value in
`deploy/.env`, `docker compose up -d caddy`, then
`wrangler secret put GRAPHHOPPER_TOKEN`. Between those two steps the proxy
answers 401 and the Worker falls back to ORS, so do them one after the other.

**Network.** Open only 80 and 443, and 22 for key-only SSH (production allows 22 from anywhere, with password logins off; limit it to your address if yours is fixed). The
alternative, a Cloudflare Tunnel (`cloudflared`) to a hostname, opens no inbound
port at all; it is not built here, and keeps the same Caddy rules or a Cloudflare
Access policy.

## Health check and the ORS fallback

- **Health:** `GET /health` returns `OK` (also what the container's
  `HEALTHCHECK` and `update.sh` use). Point an uptime monitor at
  `https://<domain>/health`. `GET /info` (not exposed) shows `data_date`, the
  age of the OSM data, to alert on a stale graph.
- **Fallback:** the Worker asks GraphHopper first and ORS when GraphHopper
  fails. `apps/worker/test/graphhopper-private.test.ts` checks it for a
  refused token (401, 403), a path rule (404), a down proxy or box (502, 503,
  504, 530), a refused connection, and an HTML error page with status 200, for
  `/loops`; `loops.test.ts` also covers a 500, an empty
  result, the 3 s timeout (8 s for the whole request) and the circuit breaker. A server-side outage (5xx,
  network, timeout) opens the GraphHopper breaker for 30 s so requests do not
  each wait for the timeout; ORS is capped at 4 calls per `/loops` while it
  is the fallback.
- **A refused token** (401 or 403 from the proxy: `GRAPHHOPPER_TOKEN` wrong
  or rotated) opens the GraphHopper breaker for 5 minutes, in `/loops`,
  and aborts the rest of that fan-out, so requests go straight
  to ORS instead of spending 6 to 12 calls on 401s. Other 4xx (such as "point
  outside the graph") still never open it. `wrangler secret put` deploys a
  new Worker version, so a corrected token is used at once. Still check
  `check-endpoint.sh` after a token change: until it passes, loops come from
  ORS and use its daily budget.

## Deploy

Both options run the same compose file. Oracle is deployed (above). Each
assumes a DNS name for the server: today the free `<ip>.sslip.io` name, later
a subdomain of a domain we own, with an `A` record to the server's address.

|                   | Oracle Always Free (Ampere A1 ARM)                                                                                                             | Small VPS (x86 or ARM, 4 to 8 GB)                                                                                    |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| **Cost**          | **Free** (£0): up to 4 OCPU and 24 GB RAM, 200 GB block storage, 10 TB outbound a month. A card is needed to sign up.                          | About **€9 to 11 a month** (the plan's figure for an 8 GB class server; check the provider's price page on the day). |
| **Size for this** | 2 OCPU and 8 GB is plenty; 4 OCPU and 24 GB leaves room to import beside the server.                                                           | 4 GB serves; **8 GB** also imports without stopping the server.                                                      |
| **Main risk**     | Idle Always Free instances can be reclaimed, and the A1 shape is often "out of capacity" in a popular region. A busy router may not look idle. | None beyond the monthly cost.                                                                                        |
| **Privacy**       | Same: token plus firewall.                                                                                                                     | Same.                                                                                                                |

### Oracle: the chosen host (2026-10-29, decision 69)

| Item         | Value                                                                                                                                                     |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Where        | Oracle Cloud Infrastructure, tenancy `ProperApps`, region UK London (`uk-london-1`). One `VM.Standard.A1.Flex`: 4 OCPU, 24 GB, 100 GB disk, Ubuntu 22.04  |
| What runs    | `deploy/docker-compose.yml`: GraphHopper and Caddy (TLS from Let's Encrypt, the bearer token, no access log); GraphHopper loggers at WARN                 |
| Access       | SSH by key only (`~/.ssh/offlead-gh`; password logins off), from any address since 2026-10-30. Never commit the key, the server's IP address or the token |
| Worker       | `GRAPHHOPPER_URL` and `GRAPHHOPPER_TOKEN` (Worker secrets); the Worker falls back to openrouteservice when the server is down                             |
| Weekly graph | A cron line on the VM runs `deploy/update.sh` on Sundays at 03:00 UTC (the line under "Scheduling it")                                                    |

**The hostname: a free sslip.io name, for now.** The app now has a domain,
`offlead.uk` (2026-10-31), so a name such as `gh.offlead.uk` is possible; the
move is still a post-release item (below). Let's Encrypt needs a DNS name, not
a bare IP address. sslip.io
is a public DNS service whose names carry the address: `<ip-with-dashes>.sslip.io`
resolves to that IP (written `<ip>.sslip.io` in tracked files; the real name
and IP are never committed). Why this is acceptable:

- Only Cloudflare's Worker resolves and calls the name. A walker's phone talks
  to the Worker, never to this server, so sslip.io's DNS sees lookups from
  Cloudflare, never from walkers.
- The name carries no secret. The token, not the name, is what keeps the
  endpoint private (`GRAPHHOPPER_URL` is still a Worker secret).
- Let's Encrypt issues a certificate for it like any other name. The name is
  visible in public certificate logs, which is harmless for the same reason.

Its weakness is that sslip.io is a third-party service we do not control: if it
failed, the name would stop resolving and the Worker would use openrouteservice
until the hostname moved. That is why it is a stop-gap. Move to a hostname on
our own domain after release.

**Move to an own domain later** (the plan's post-release item):

1. At the domain's DNS, add an `A` record for a name such as `gh.<domain>` to
   the server's public IP (no proxy: Caddy needs to answer the Let's Encrypt
   challenge itself, so a Cloudflare record must be "DNS only").
2. On the VM, set `GH_DOMAIN=gh.<domain>` in `deploy/.env`, then
   `docker compose up -d caddy`. Caddy gets a new certificate on the first
   request (ports 80 and 443 are already open).
3. Run `../check-endpoint.sh https://gh.<domain> "$GRAPHHOPPER_TOKEN"`.
4. Update the Worker secret: `wrangler secret put GRAPHHOPPER_URL` with
   `https://gh.<domain>` (the token does not change). `wrangler secret put`
   deploys a new Worker version, so it applies at once. Send one real `/loops`.
5. Re-run the DPIA's section 9 (no change to what is sent is expected), then
   delete nothing on sslip.io (there is nothing to delete).

**Guardrails against a bill (tenancy `ProperApps`).** Detail and trial-end
steps are in `docs/audits/spend.md`.

- A quota policy `always-free-only` caps the whole tenancy at 4 A1 OCPU, 24 GB
  of A1 memory and 200 GB of block storage, and **zero of every other compute
  shape**. Oracle refuses anything else.
- A budget `offlead-any-spend` of 1 a month emails the account owner at the
  first penny of actual or forecast spend.
- The account is in Oracle's 30-day trial. At its end it becomes Always Free by
  itself. **Never press "Upgrade to Pay As You Go".**

**Idle reclaim, and the memory pre-touch.** Oracle may reclaim an Always Free
instance that stays idle: its CPU, network and memory use under 20% for 7
days. This server idles between walks, so the JVM keeps a pre-touched heap
of about 6 GB resident (the JVM's `AlwaysPreTouch` option touches the heap's
pages at start; the heap size and options are set on the VM in `deploy/.env`
through `GH_XMX`, `GH_MEM_LIMIT` and the JVM options). That is more than 20% of
the VM's 24 GB, so the instance does not count as idle. Keep resident memory
above 20% of the VM's memory if the VM is ever resized, and check it with
`free -m` or `docker stats` after a restart. If it is reclaimed anyway, the Worker falls
back to openrouteservice and the service is rebuilt from this folder on a new
VM (`runbook.md`, "GraphHopper on Oracle").

### A. Oracle Always Free ARM (the steps for a new VM)

1. **Create** (the owner's account): an Always Free
   `VM.Standard.A1.Flex` instance, Ubuntu 22.04 aarch64 (done: 4 OCPU, 24 GB,
   100 GB boot volume, a public IP, in UK London). If the region says "out of capacity", retry
   later or another availability domain.
2. **Reclaim risk:** Oracle may reclaim an Always Free instance whose CPU, network
   and memory stay under their idle thresholds for a week; this server idles
   between walks. **Do not upgrade the account to pay-as-you-go to avoid it**
   (decision 69): the heap pre-touch above keeps memory above the threshold
   instead. Keep `current` and the image reproducible: the whole service can be
   rebuilt on any host with `build-graph`.
3. **Network:** in the VCN's security list allow ingress TCP 80 and 443 from
   anywhere and 22 from your address. Oracle's Ubuntu image also has its own
   firewall rules: `sudo iptables -I INPUT 5 -p tcp --dport 80 -j ACCEPT`,
   the same for 443, then `sudo netfilter-persistent save`.
4. **Install Docker** (`curl -fsSL https://get.docker.com | sh`, or the distro
   packages) and add yourself to the `docker` group.
5. **Run:**

   ```sh
   git clone <the repo> /opt/offlead && cd /opt/offlead/services/graphhopper/deploy
   cp deploy.env.example .env      # set GH_DOMAIN (<ip-with-dashes>.sslip.io), GRAPHHOPPER_TOKEN (openssl rand -hex 32); the memory values suit 24 GB
   docker compose build            # builds natively for arm64 (javac compiles the areas tool and our import)
   ./update.sh                     # the first UK graph (the longest step), with the build's memory limit
   docker compose up -d
   ../check-endpoint.sh https://$GH_DOMAIN "$GRAPHHOPPER_TOKEN"
   ```

   Then give the Worker `GRAPHHOPPER_URL=https://<domain>` and
   `GRAPHHOPPER_TOKEN` (secrets), and send one real `/loops`.

6. **Update:** the data weekly with the cron line above (`deploy/update.sh`); the
   code (jar, config, models) with `git pull && docker compose build && docker
compose up -d`. Check the privacy logging again after a jar upgrade (below).
   A code change that changes the graph (a model naming another encoded value,
   such as the change to `offlead_<area>`) needs a new graph built by the new
   image: `git pull && docker compose build && ./update.sh` (it builds with the
   new image and starts a new server container on the new graph), not
   `docker compose up -d` on the old graph, which the new model cannot read.
   The first build with encoded values: `BUILD_STOPS_SERVER=1 ./update.sh`, so
   the old server and its larger heap are stopped for it (docs/evidence/GH-EV,
   "Deploy steps").
7. **Keep it private:** the token, `GH_*` ports unpublished (the compose file
   publishes none), 22 limited to your address, `unattended-upgrades` on, and
   `check-endpoint.sh` in the monitor.

### B. Small paid VPS

1. **Create** (the founder's account): any Linux VPS with 4 GB RAM or more
   (8 GB recommended), Ubuntu 22.04 or 24.04, x86 or ARM; the same image builds
   on either. Note the monthly price; delete the server to stop paying.
2. **Network:** a provider firewall or `ufw` that allows 22 (your address), 80
   and 443 only: `sudo ufw default deny incoming && sudo ufw allow 80,443/tcp &&
sudo ufw allow from <your address> to any port 22 && sudo ufw enable`.
3. **Swap (4 GB servers only):** the import needs more than the server serves,
   so `sudo fallocate -l 6G /swapfile && sudo chmod 600 /swapfile && sudo
mkswap /swapfile && sudo swapon /swapfile`, and stop the server during the
   build (`docker compose stop graphhopper` before `build-graph`).
4. **Install Docker and run:** as in A.4 and A.5.
5. **Update and keep private:** as in A.6 and A.7. With a provider that has
   snapshots, take one after the first good build.

### Which to choose

**Oracle was chosen (2026-10-29, decision 69).** It is free and large, but the
idle-reclaim and capacity risks fall on a service that should always be up; the
ORS fallback covers an outage but loses the loop quality. The heap pre-touch
and the "never upgrade" rule answer the reclaim risk. A VPS costs about 10 a
month and has none of those risks, and remains the move if Oracle ever
reclaims the instance for good. Moving between them is cheap: the image and
the build are the same, and only `GRAPHHOPPER_URL` changes in the Worker.

## Privacy: what is logged

The Worker never logs coordinates, and this server must not either. Two
GraphHopper loggers would, so `config.yml` sets both to WARN:

- `com.graphhopper.resources` logs one INFO line per `/route` request (client
  address, user agent, profile, distance);
- `com.graphhopper.http` (`MultiExceptionMapper`) logs rejected requests at
  INFO **with their coordinates and a stack trace**, e.g. "Point 0 is out of
  bounds: 55.9533,-3.1883".

There is no access log (`request_log.appenders: []`), and the Caddyfile has none.
Checked on a real server with a rejected and a normal request: the INFO config
logged both, the WARN config logged neither and no coordinates
(`docs/evidence/GH-WIRE/curl.txt`). Keep it that way when upgrading the jar:
re-check with that test, because logger names and levels change between
releases.

## Development: by hand against `pipeline/out`

This is how the device rig (`scripts/device-rig.sh`) runs it on the Mac, with a
graph built from a git-ignored extract. For a deployment use the sections above.

You need Java 21, `osmium-tool` (`brew install osmium-tool`) and the 11.1 jar.
The commands run from the repo root; `pipeline/spikes/router-setup.sh` checks
the jar's pinned SHA-256 and the extract's published MD5.

```sh
export JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home   # macOS; any Java 21 elsewhere
export TOOLS=$PWD/pipeline/out/tools
zsh pipeline/spikes/router-setup.sh tools
zsh pipeline/spikes/router-setup.sh extract europe/united-kingdom/england/greater-london
export REGION=greater-london
PBF=$TOOLS/osm/$REGION-latest.osm.pbf
for kind in green roads water residential; do zsh pipeline/spikes/router-setup.sh $kind $REGION $PBF; done
cd services/graphhopper
# Our import (Java's source launcher compiles ext/OffleadImport.java on the fly):
$JAVA_HOME/bin/java -Xmx4g -Xms1g \
  -Ddw.graphhopper.datareader.file=$PBF \
  -Ddw.graphhopper.graph.location=$TOOLS/gh/graph-$REGION-ev \
  -Ddw.graphhopper.offlead.areas.directory=$TOOLS/gh/areas-$REGION \
  -cp $TOOLS/gh/graphhopper-web-11.1.jar ext/OffleadImport.java import config.yml
# The stock server; no areas:
$JAVA_HOME/bin/java -Xmx3g -XX:G1HeapRegionSize=4m \
  -Ddw.graphhopper.graph.location=$TOOLS/gh/graph-$REGION-ev \
  -jar $TOOLS/gh/graphhopper-web-11.1.jar server config.yml
```

The stock `import` refuses this config (`Unknown encoded value: offlead_green`):
only our import knows how to set those values. The server listens on 8989,
admin 8990 (override with
`-Ddw.server.application_connectors[0].port=...` and
`-Ddw.server.admin_connectors[0].port=...`). `curl -s localhost:8989/health`
answers `OK`; `/info` gives the version, the profiles and the bounding box.

Measured on the London extract (129 MB, 943,205 nodes, 1,187,400 edges) on an
M-series Mac: the areas take about 20 s in all since 2026-10-29 (3.5 minutes before, water
170 s of it), the import 10 s with a 3 GB heap (112 s when the areas were tested per
edge), and the graph is 72 MB on disk. A round trip takes under 10 ms on London
(0.4 to 1.2 s when GraphHopper tested the areas per request), and the Worker sends
8 per `/loops` (12 for targets up to 45 minutes, all returned to the client:
docs/evidence/C6-C7).

## Checking the service

`pipeline/spikes/gh-wire-check.ts` posts `/loops` to a running Worker that
points at the server and checks the answer (at least 3 candidates, real path
and road ranges, lengths within +-15% of the target). Its London transcript is
`docs/evidence/GH-WIRE/transcript.txt`.
