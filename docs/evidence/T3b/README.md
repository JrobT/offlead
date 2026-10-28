# T3b: GraphHopper service packaging (host-agnostic part)

What was built is in `services/graphhopper/README.md`. This folder is the proof
of what ran. Machine: an M-series Mac, Java 21 (Homebrew), `osmium-tool`, **no
Docker**. Ports 8996 (API) and 8998 (admin). Everything below used Greater
London (and the Isle of Man for the swap tests) from Geofabrik, in a scratch
directory outside the repo; no `pipeline/out` graph, area or config was read.

## 1. Weekly build script, Greater London (`build-graph.sh`, run from the checkout)

The jar was downloaded by the script itself and checked against the pinned
SHA-256; the extract's published `.md5` was checked.

```
extract 123 MB; heaps: areas 2g, import 3g
green       read 51835,  kept 13220  16 s
busy roads  read 153304, kept 55785   9 s
water       read 13731,  kept 11925  320 s   (CPU shared with a test run)
residential read 18857,  kept 18857  117 s
graph built in 188 s: 71M   (areas 18M)
smoke test on port 8996 -> passed
current -> releases/20261028T131849Z (previous: none)
```

## 2. Serve and one `/route` round trip (`serve.sh`)

`serve.sh` on the new `current` graph: `/health` is `OK`; `/info` says version
11.1, profiles `foot_green_tuned`, `foot_green`, `foot`, `data_date` the
extract's. The Worker's request shape (profile `foot_green_tuned`,
`round_trip`, 4 points, heading 20, `ch.disable`, details `road_class` and
`road_environment`) from Trafalgar Square, asking 2,250 m:

```
HTTP 200 in 1.33 s   distance 2193 m   time 1598 s   122 points (LineString)
road_class: 41 ranges: footway, other, pedestrian, residential, service, steps, unclassified
```

Privacy: after that request and a rejected one (a point outside the graph,
HTTP 400), the server log held 45 lines and **0** coordinates.

## 3. In the image's layout (no Docker: the directory the Dockerfile builds)

The jar, `GhAreas` compiled with `javac` to `areas-classes/`, the config, models
and scripts were copied as the Dockerfile's `COPY` lines do, and run through
`entrypoint.sh build-graph` and `entrypoint.sh serve` (Isle of Man, a 5 MB
extract, with `RESTART_CMD` starting the live server):

| Case                                                              | Result                                                                                         |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| A. build with a restart hook and health check                     | smoke passed, `current` swapped from the London release, server restarted and healthy          |
| B. restart that never becomes healthy (`HEALTH_TIMEOUT=4`)        | rolled `current` back to the previous release, removed the new one, exit 1                     |
| C. `--rollback`                                                   | `current` pointed at the older release                                                         |
| D. a good build when two releases exist                           | swapped, restarted, healthy, and **pruned the oldest** (two releases kept)                      |

## 4. The private endpoint

- Worker side: `apps/worker/test/graphhopper-private.test.ts`, 19 tests. A
  negative control (removing the new `trim()`) made 3 of them fail.
- Server side: `deploy/Caddyfile` could **not** be run (no Caddy, no Docker).
  `check-endpoint.sh` was run against GraphHopper with no gate in front as a
  negative control, and failed as it must:

```
ok    GET /health, no token (200)
FAIL  POST /route, no token: wanted 401, got 400
FAIL  POST /route, wrong token: wanted 401, got 400
FAIL  GET /info, no token: wanted 404, got 200
```

  Run it against the real deployment; that is the proof of the proxy.

## 5. Processes

Every GraphHopper process was stopped by PID or by listener on 8996/8998; the
ports were checked free at the end.
