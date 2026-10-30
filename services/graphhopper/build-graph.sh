#!/usr/bin/env bash
# Weekly graph build: download the OSM extract, build the six custom areas,
# import a new graph, smoke-test it, then swap it in atomically.
#
#   build-graph.sh                          the UK (regions.json "gb"), the default
#   build-graph.sh --region europe/united-kingdom/england/greater-london
#                                           a Geofabrik path (the small one for tests)
#   build-graph.sh --mark-good              after a healthy start: record `current` as the
#                                           last good release (deploy/update.sh does it)
#   build-graph.sh --rollback               point `current` back at the last good release and
#                                           delete the failed one (exit 3: nothing to roll back
#                                           to; 4: refused, the last good release was served by
#                                           other code)
#
# Layout under $DATA_DIR (the container's /data volume):
#   releases/<UTC stamp>/{graph,areas,import.log,built-by}   one directory per build (the
#                                         areas are read by the import only, kept for checks;
#                                         built-by is the fingerprint of the code that built it)
#   current -> releases/<stamp>           what serve.sh runs; replaced atomically
#   last-good                             "<stamp> <fingerprint>": the release a server was last
#                                         healthy on, and that server's code (releases.sh)
#   tools/ work/                          the jar (host runs only) and scratch space
#
# A live graph is never imported over (an import deletes its target first): each
# build goes into releases/<stamp>.building, is checked by starting a second
# server on it, and only then renamed and linked. Pruning never removes `current`
# or the last good release. A running server holds the old graph in RAM, so a new
# release takes effect on the next restart: set RESTART_CMD (and HEALTH_URL) to
# have this script restart, check, mark good or roll back by itself, or restart
# by hand and then run --mark-good (deploy/update.sh does both for docker compose).
#
# Environment (all optional):
#   DATA_DIR        data root (default ./data next to this script; /data in the image)
#   GH_EXTRACT_URL  Geofabrik .osm.pbf URL (default: the UK; the .md5 beside it is checked)
#   IMPORT_XMX      import heap (default 3g for an extract under 600 MB, else 8g: the UK import
#                   holds at most 5.1 GB, and finishes in 5g with full collections, docs/evidence/GH-EV)
#   AREAS_XMX       heap for the areas tool (default 2g under 600 MB, else 12g: the UK finishes in 8g)
#   SMOKE_XMX       heap of the smoke-test server (default 3g: the UK graph holds 1.2 GB,
#                   at most 1.7 GB with 12 round trips at once, docs/evidence/GH-EV)
#   AREA_SIMPLIFY_M simplification of green, water and residential in metres (the tool's default: 5)
#   AREA_MIN_M2     smallest green, water or residential polygon kept, m2 (the tool's default: 1000)
#   MIN_FREE_GB     refuse to start with less free disk (default 20; use 2 for London)
#   KEEP_RELEASES   releases kept: current and the last good one always, then the newest others
#                   (never a FAILED one) up to this many in all (default 2)
#   SMOKE_POINT     "lat,lon" for the smoke test (default Trafalgar Square, in London and the UK)
#   SMOKE_PORT / SMOKE_ADMIN_PORT   ports of the test server (default 18989 / 18990)
#   RESTART_CMD     run after the swap to restart the live server (shell command)
#   HEALTH_URL      the live server's /health, polled after RESTART_CMD (required with it)
#   HEALTH_TIMEOUT  seconds to wait for it (default 300)
# Privacy: nothing here logs a coordinate except the fixed, public smoke point.
set -euo pipefail
# shellcheck source=common.sh
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
# shellcheck source=releases.sh
. "$HERE/releases.sh"

EXTRACT_URL=${GH_EXTRACT_URL:-https://download.geofabrik.de/europe/united-kingdom-latest.osm.pbf}
MIN_FREE_GB=${MIN_FREE_GB:-20}
KEEP=${KEEP_RELEASES:-2}
SMOKE_POINT=${SMOKE_POINT:-51.5080,-0.1281}
SMOKE_PORT=${SMOKE_PORT:-18989}
SMOKE_ADMIN_PORT=${SMOKE_ADMIN_PORT:-18990}
RESTART_CMD=${RESTART_CMD:-}
HEALTH_URL=${HEALTH_URL:-}
ACTION=build

while [[ $# -gt 0 ]]; do
  case $1 in
    --region) EXTRACT_URL=https://download.geofabrik.de/${2:?--region needs a Geofabrik path}; EXTRACT_URL=${EXTRACT_URL%/}-latest.osm.pbf; shift ;;
    --rollback) ACTION=rollback ;;
    --mark-good) ACTION=mark-good ;;
    -h | --help) awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"; exit 0 ;;
    *) die "unknown option: $1" ;;
  esac
  shift
done

[[ -z $RESTART_CMD || -n $HEALTH_URL ]] || die "RESTART_CMD needs HEALTH_URL (how else to know the restart worked?)"
mkdir -p "$DATA_DIR/releases" "$DATA_DIR/work"

restart_and_check() {
  [[ -n $RESTART_CMD ]] || return 0
  say "restarting the live server"
  bash -c "$RESTART_CMD" || return 1
  wait_health "$HEALTH_URL" "${HEALTH_TIMEOUT:-300}"
}

# ---- mark good, rollback ------------------------------------------------------
if [[ $ACTION == mark-good ]]; then
  mark_good
  prune_releases "$KEEP"
  exit 0
fi
if [[ $ACTION == rollback ]]; then
  rc=0
  rollback_release || rc=$?
  ((rc == 0)) || exit "$rc"
  say "restart the server to use it"
  restart_and_check || die "the rolled-back release did not become healthy"
  exit 0
fi

# ---- lock, scratch space, clean-up -----------------------------------------
# A recorded pid cannot tell a live build from a killed one in a container:
# every build there is PID 1, so after `docker stop` the next build saw "pid 1"
# alive and refused. flock(1) is released by the kernel when the build's
# processes end, however they end, and works across containers on one volume.
LOCK=$DATA_DIR/.build.lock
if command -v flock >/dev/null; then
  exec 9>>"$DATA_DIR/.build.flock"
  flock -n 9 || die "another build is running (it holds $DATA_DIR/.build.flock)"
  [[ -d $LOCK ]] && say "removing an old lock directory" && rm -rf "$LOCK"
  LOCK="" # nothing for cleanup() to remove
else
  # No flock (a macOS host): a directory with the pid and the host's name. A
  # lock from another host (a container) or from a pid that is gone is stale.
  if ! mkdir "$LOCK" 2>/dev/null; then
    read -r old host <"$LOCK/pid" 2>/dev/null || true
    if [[ -n ${old:-} && ${host:-} == "$(hostname)" ]] && kill -0 "$old" 2>/dev/null; then
      die "another build is running (pid $old)"
    fi
    say "removing a stale lock"; rm -rf "$LOCK"; mkdir "$LOCK"
  fi
  echo "$$ $(hostname)" >"$LOCK/pid"
fi

STAMP=$(date -u +%Y%m%dT%H%M%SZ)
WORK=$DATA_DIR/work/$STAMP
BUILDING=$DATA_DIR/releases/$STAMP.building
SMOKE_PID=""
cleanup() {
  local rc=$?
  if [[ -n $SMOKE_PID ]]; then kill "$SMOKE_PID" 2>/dev/null || true; wait "$SMOKE_PID" 2>/dev/null || true; fi
  rm -rf "$WORK" "$DATA_DIR/.current.new"
  if [[ $rc != 0 && -n $BUILDING && -d $BUILDING ]]; then
    say "build failed; the half-built release is removed (log: $DATA_DIR/last-failed-import.log, if there was an import)"
    [[ -f $BUILDING/import.log ]] && cp "$BUILDING/import.log" "$DATA_DIR/last-failed-import.log"
    rm -rf "$BUILDING"
  fi
  [[ -z $LOCK ]] || rm -rf "$LOCK"
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

require_java
ensure_jar
command -v osmium >/dev/null || die "osmium-tool is missing (apt install osmium-tool, or brew install osmium-tool)"
command -v perl >/dev/null || die "perl is missing"

free_kb=$(df -Pk "$DATA_DIR" | awk 'NR==2 {print $4}')
(( free_kb / 1048576 >= MIN_FREE_GB )) || die "less than ${MIN_FREE_GB} GB free in $DATA_DIR (set MIN_FREE_GB to override)"
mkdir -p "$WORK" "$BUILDING/areas"

# ---- 1. the extract, md5-checked -------------------------------------------
PBF=$WORK/extract.osm.pbf
say "downloading the extract (its published md5 is checked)"
curl -fsS -m 60 --retry 3 -o "$PBF.md5" "$EXTRACT_URL.md5" || die "could not fetch the extract's .md5"
curl -fsSL --retry 3 --retry-delay 10 -o "$PBF" "$EXTRACT_URL" || die "extract download failed"
[[ $(md5_of "$PBF") == "$(cut -d' ' -f1 "$PBF.md5")" ]] || die "md5 mismatch on the extract"
size=$(wc -c <"$PBF" | tr -d ' ')
if (( size < 600000000 )); then def_import=3g; def_areas=2g; else def_import=8g; def_areas=12g; fi
def_smoke=3g
IMPORT_XMX=${IMPORT_XMX:-$def_import}
SMOKE_XMX=${SMOKE_XMX:-$def_smoke}
AREAS_XMX=${AREAS_XMX:-$def_areas}
say "extract $((size / 1048576)) MB; heaps: areas $AREAS_XMX, import $IMPORT_XMX, smoke server $SMOKE_XMX"

# ---- 2. the six custom areas -----------------------------------------------
# The osmium filters are those of pipeline/spikes/router-setup.sh (green,
# roads, water, residential); the geometry is GhAreas (areas.java). Keep them in step.
# Every export is GeoJSON lines, which the tool reads one feature at a time: the
# UK green file read whole ran out of an 8 GB heap (docs/evidence/GH-WEEKLY).
run_areas() {
  if [[ -f ${AREAS_CLASSES:-$HERE/areas-classes}/GhAreas.class ]]; then
    "$JAVA" -Xmx"$AREAS_XMX" -cp "$GH_JAR:${AREAS_CLASSES:-$HERE/areas-classes}" GhAreas "$@"
  else
    "$JAVA" -Xmx"$AREAS_XMX" -cp "$GH_JAR" "${AREAS_SRC:-$HERE/../../pipeline/spikes/graphhopper/areas.java}" "$@"
  fi
}
A=$BUILDING/areas
# Options for green, water and residential (busy keeps its own); empty: the tool's defaults.
LIGHT=()
[[ -z ${AREA_SIMPLIFY_M:-} ]] || LIGHT+=("--simplify-m=$AREA_SIMPLIFY_M")
[[ -z ${AREA_MIN_M2:-} ]] || LIGHT+=("--min-m2=$AREA_MIN_M2")
say "area: green"
osmium tags-filter -O -o "$WORK/green.osm.pbf" "$PBF" \
  a/leisure=park,common,nature_reserve,recreation_ground,dog_park \
  a/landuse=grass,meadow,recreation_ground,village_green,forest \
  a/natural=grassland,scrub,heath,wood
osmium export -O -o "$WORK/green.geojsonseq" -f geojsonseq -x print_record_separator=false \
  --geometry-types=polygon "$WORK/green.osm.pbf"
run_areas green "$WORK/green.geojsonseq" "$A/green.geojson" ${LIGHT[@]+"${LIGHT[@]}"}
rm -f "$WORK/green."*

say "area: busy roads"
osmium tags-filter -O -o "$WORK/roads.osm.pbf" "$PBF" \
  w/highway=motorway,motorway_link,trunk,trunk_link,primary,primary_link,secondary,secondary_link,tertiary,tertiary_link,unclassified,residential,living_street
osmium export -O -o "$WORK/roads.geojsonseq" -f geojsonseq -x print_record_separator=false \
  --geometry-types=linestring "$WORK/roads.osm.pbf"
run_areas busy "$WORK/roads.geojsonseq" "$A/busy.geojson"
rm -f "$WORK/roads."*

say "area: water"
osmium tags-filter -O -o "$WORK/water.osm.pbf" "$PBF" \
  w/waterway=river,stream,canal,brook a/natural=water a/landuse=reservoir,basin
osmium export -O -o "$WORK/water.geojsonseq" -f geojsonseq -x print_record_separator=false \
  "$WORK/water.osm.pbf"
run_areas water "$WORK/water.geojsonseq" "$A/water.geojson" ${LIGHT[@]+"${LIGHT[@]}"}
rm -f "$WORK/water."*

say "area: residential"
osmium tags-filter -O -o "$WORK/residential.osm.pbf" "$PBF" a/landuse=residential
osmium export -O -o "$WORK/residential.geojsonseq" -f geojsonseq -x print_record_separator=false \
  --geometry-types=polygon "$WORK/residential.osm.pbf"
run_areas residential "$WORK/residential.geojsonseq" "$A/residential.geojson" ${LIGHT[@]+"${LIGHT[@]}"}
rm -f "$WORK/residential."*

# T39: two areas the models do not route on by default. Livestock (farmland and
# pasture) is only read back as a path detail, for the loop's livestock notice;
# meet (dog parks, playgrounds and schools, with a 25 m band, points included) is
# avoided by the "fewer likely meeting points" option.
say "area: livestock"
osmium tags-filter -O -o "$WORK/livestock.osm.pbf" "$PBF" a/landuse=farmland a/meadow=pasture
osmium export -O -o "$WORK/livestock.geojsonseq" -f geojsonseq -x print_record_separator=false \
  --geometry-types=polygon "$WORK/livestock.osm.pbf"
run_areas livestock "$WORK/livestock.geojsonseq" "$A/livestock.geojson" ${LIGHT[@]+"${LIGHT[@]}"}
rm -f "$WORK/livestock."*

say "area: meeting points"
osmium tags-filter -O -o "$WORK/meet.osm.pbf" "$PBF" \
  n/leisure=dog_park,playground n/amenity=school a/leisure=dog_park,playground a/amenity=school
osmium export -O -o "$WORK/meet.geojsonseq" -f geojsonseq -x print_record_separator=false \
  --geometry-types=point,polygon "$WORK/meet.osm.pbf"
run_areas meet "$WORK/meet.geojsonseq" "$A/meet.geojson" ${LIGHT[@]+"${LIGHT[@]}"}
rm -f "$WORK/meet."*

# ---- 3. import into the new directory ---------------------------------------
# The Offlead import (ext/OffleadImport.java, on the pinned jar) stores the areas
# as encoded values (offlead_green ...): the server then never tests an area
# (GraphHopper 11.1 would, on every request: docs/evidence/GH-EV).
run_import() {
  if [[ -f ${IMPORT_CLASSES:-$HERE/import-classes}/OffleadImport.class ]]; then
    "$JAVA" "$@" -cp "$GH_JAR:${IMPORT_CLASSES:-$HERE/import-classes}" OffleadImport import config.yml
  else
    "$JAVA" "$@" -cp "$GH_JAR" "${IMPORT_SRC:-$HERE/ext/OffleadImport.java}" import config.yml
  fi
}
say "importing the graph"
t0=$SECONDS
# 4 MB heap regions: the graph is held in 1 MB arrays, which G1 stores one per
# region (twice their size) when the regions are 2 MB, as they are up to a 4g heap.
(cd "$HERE" && run_import -Xmx"$IMPORT_XMX" -Xms1g -XX:G1HeapRegionSize=4m -XX:+ExitOnOutOfMemoryError \
  -Ddw.graphhopper.datareader.file="$PBF" \
  -Ddw.graphhopper.graph.location="$BUILDING/graph" \
  -Ddw.graphhopper.offlead.areas.directory="$A") >"$BUILDING/import.log" 2>&1 || die "import failed (log: $DATA_DIR/last-failed-import.log)"
[[ -f $BUILDING/graph/properties ]] || die "import finished without a graph"
rm -rf "$WORK"
say "graph built in $((SECONDS - t0)) s: $(du -sh "$BUILDING/graph" | cut -f1)"

# ---- 4. smoke test: serve the new graph on a spare port ----------------------
say "smoke test on port $SMOKE_PORT"
(cd "$HERE" && exec "$JAVA" -Xmx"$SMOKE_XMX" -XX:G1HeapRegionSize=4m \
  -Ddw.graphhopper.graph.location="$BUILDING/graph" \
  "-Ddw.server.application_connectors[0].port=$SMOKE_PORT" \
  "-Ddw.server.admin_connectors[0].port=$SMOKE_ADMIN_PORT" \
  -jar "$GH_JAR" server config.yml) >"$BUILDING/smoke.log" 2>&1 &
SMOKE_PID=$!
wait_health "http://127.0.0.1:$SMOKE_PORT/health" 300 || die "the new graph's server did not become healthy"
lat=${SMOKE_POINT%,*}; lon=${SMOKE_POINT#*,}
# The Worker's own request shape (apps/worker/src/router/graphhopper.ts).
body=$(printf '{"profile":"foot_green_tuned","points":[[%s,%s]],"algorithm":"round_trip","round_trip.distance":2000,"round_trip.seed":1,"round_trip.points":4,"headings":[20],"ch.disable":true,"details":["road_class","road_environment"],"points_encoded":false,"instructions":false,"elevation":false}' "$lon" "$lat")
# About a second on a UK graph (docs/evidence/GH-EV); 2 minutes leaves room on a busy box.
reply=$(curl -s -m 120 -w '\n%{http_code}' -H 'Content-Type: application/json' --data "$body" "http://127.0.0.1:$SMOKE_PORT/route") || true
[[ ${reply##*$'\n'} == 200 && $reply == *'"distance"'* ]] || die "smoke /route failed (HTTP ${reply##*$'\n'}); is SMOKE_POINT inside this extract?"
kill "$SMOKE_PID"; wait "$SMOKE_PID" 2>/dev/null || true; SMOKE_PID=""
rm -f "$BUILDING/smoke.log"
say "smoke test passed"

# ---- 5. swap ----------------------------------------------------------------
prev=$(current_release)
swap_in "$STAMP"
BUILDING=""   # nothing left for cleanup() to remove
say "current -> $STAMP (previous: ${prev:-none})"

if [[ -n $RESTART_CMD ]]; then
  if restart_and_check; then
    mark_good
  else
    say "the restarted server is not healthy: rolling back to the last good release"
    if rollback_release; then restart_and_check || say "the last good release is not healthy either"; fi
    die "the new release failed its health check after the restart"
  fi
else
  say "restart the server on it, then run build-graph --mark-good once it is healthy"
fi

# ---- 6. prune (current and the last good release always stay) ----------------
prune_releases "$KEEP"
say "done: $STAMP"
