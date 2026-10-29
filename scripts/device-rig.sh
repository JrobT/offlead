#!/usr/bin/env bash
# Device rig for Checkpoint C: a Worker and GraphHopper on this Mac, and a debug
# APK on a phone (or emulator) that reaches the Worker through `adb reverse`.
#
#   scripts/device-rig.sh                 build (if needed), start, install on the one attached device
#   scripts/device-rig.sh --stop          stop everything by port and remove the adb reverse
#   scripts/device-rig.sh --graph-only    build the graph and stop (no servers, no APK)
#   scripts/device-rig.sh --no-apk        servers and reverse only
#   scripts/device-rig.sh --extract europe/united-kingdom/england/greater-london
#                                         use this Geofabrik path instead of the env file
#
# Privacy: this script contains no location. The extract comes from the
# git-ignored pipeline/out/device-rig.env (RIG_EXTRACT_URL=<Geofabrik .osm.pbf
# URL>), and nothing here prints it, the region it names, or the device serial.
# Graphs, extracts and logs live under the main checkout's git-ignored
# pipeline/out/ (so they survive a worktree being removed).
set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
COMMON=$(git -C "$ROOT" rev-parse --path-format=absolute --git-common-dir)
MAIN=$(dirname "$COMMON")
OUT=${RIG_OUT:-$MAIN/pipeline/out}
TOOLS=$OUT/tools
RIGDIR=$OUT/rig
ENV_FILE=${RIG_ENV:-$OUT/device-rig.env}

# Slot 6 by default; override for another slot.
WORKER_PORT=${RIG_WORKER_PORT:-8793}
INSPECTOR_PORT=${RIG_INSPECTOR_PORT:-9293}
GH_PORT=${RIG_GH_PORT:-8995}
GH_ADMIN_PORT=${RIG_GH_ADMIN_PORT:-8997}

export JAVA_HOME=${JAVA_HOME:-/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home}
export ANDROID_HOME=${ANDROID_HOME:-$HOME/Library/Android/sdk}
ADB=${ADB:-$ANDROID_HOME/platform-tools/adb}
GH_JAR=$TOOLS/gh/graphhopper-web-11.1.jar

EXTRACT_ARG=""; DO_STOP=0; GRAPH_ONLY=0; NO_APK=0; SERIAL=${ANDROID_SERIAL:-}
while [[ $# -gt 0 ]]; do
  case $1 in
    --stop) DO_STOP=1 ;;
    --graph-only) GRAPH_ONLY=1 ;;
    --no-apk) NO_APK=1 ;;
    --extract) EXTRACT_ARG=${2:?--extract needs a Geofabrik path}; shift ;;
    --serial) SERIAL=${2:?--serial needs a value}; shift ;;
    -h|--help) sed -n 2,15p "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done

say() { printf '[rig] %s\n' "$*"; }
die() { printf '[rig] ERROR: %s\n' "$*" >&2; exit 1; }

adb_() {
  if [[ -n $SERIAL ]]; then "$ADB" -s "$SERIAL" "$@"; else "$ADB" "$@"; fi
}

kill_port() {
  local pids
  pids=$(lsof -nP -tiTCP:"$1" -sTCP:LISTEN 2>/dev/null || true)
  if [[ -n $pids ]]; then
    # workerd is a child of wrangler, which respawns it: stop the wrangler
    # ancestors (found from the listener, so only this port's tree) first.
    local p pp
    for p in $pids; do
      pp=$p
      while [[ -n $pp && $pp -gt 1 ]]; do
        pp=$(ps -o ppid= -p "$pp" 2>/dev/null | tr -d ' ')
        [[ -n $pp ]] || break
        if ps -o command= -p "$pp" 2>/dev/null | grep -q -E 'wrangler|pnpm.* exec'; then pids="$pids $pp"; else break; fi
      done
    done
    # shellcheck disable=SC2086
    kill $pids 2>/dev/null || true
    for _ in 1 2 3 4 5 6 7 8 9 10; do
      lsof -nP -tiTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1 || return 0
      sleep 0.5
    done
    # shellcheck disable=SC2086
    kill -9 $pids 2>/dev/null || true
  fi
}

stop_all() {
  say "stopping Worker ($WORKER_PORT, $INSPECTOR_PORT) and GraphHopper ($GH_PORT, $GH_ADMIN_PORT)"
  for p in "$WORKER_PORT" "$INSPECTOR_PORT" "$GH_PORT" "$GH_ADMIN_PORT"; do kill_port "$p"; done
  if [[ -x $ADB ]]; then
    adb_ reverse --remove "tcp:$WORKER_PORT" >/dev/null 2>&1 || true
    say "adb reverse tcp:$WORKER_PORT removed (if it was set)"
  fi
}

if [[ $DO_STOP == 1 ]]; then stop_all; exit 0; fi

# ---- 1. Which extract ------------------------------------------------------
if [[ -n $EXTRACT_ARG ]]; then
  URL=https://download.geofabrik.de/${EXTRACT_ARG#/}-latest.osm.pbf
  say "extract: from --extract"
else
  [[ -f $ENV_FILE ]] || die "no env file; create pipeline/out/device-rig.env with RIG_EXTRACT_URL=<Geofabrik .osm.pbf URL> (git-ignored), or pass --extract"
  URL=$(grep -E '^RIG_EXTRACT_URL=' "$ENV_FILE" | head -1 | cut -d= -f2-)
  [[ -n $URL ]] || die "RIG_EXTRACT_URL is empty in the env file"
  say "extract: from the git-ignored env file"
fi
# Files are named by a hash, so no region name appears in a path, log or prompt.
KEY=rig-$(printf '%s' "$URL" | shasum | cut -c1-8)
PBF=$TOOLS/osm/$KEY.osm.pbf
# "-ev": the areas are encoded values in the graph (services/graphhopper/ext); a graph
# built before that cannot be served with the service's config, so it is not reused.
GRAPH=$TOOLS/gh/graph-$KEY-ev
AREAS=$TOOLS/gh/areas-$KEY
mkdir -p "$RIGDIR" "$TOOLS/osm" "$TOOLS/gh"
# router-setup.sh keeps its work files under <this checkout>/pipeline/out/tools;
# in a worktree that is a link to the main checkout's (git-ignored) one.
if [[ ! -e $ROOT/pipeline/out ]]; then ln -s "$OUT" "$ROOT/pipeline/out"; fi
[[ -f $GH_JAR ]] || die "GraphHopper jar missing: run 'zsh pipeline/spikes/router-setup.sh tools' first"
command -v osmium >/dev/null || die "osmium-tool missing (brew install osmium-tool)"

# ---- 2. Graph --------------------------------------------------------------
build_graph() {
  local t0=$SECONDS
  if [[ ! -f $PBF ]]; then
    say "downloading the extract (md5-checked)"
    curl -sSLf -m 60 --retry 3 -o "$PBF.md5.tmp" "$URL.md5"
    curl -sSLf --retry 3 -o "$PBF.tmp" "$URL"
    [[ $(md5 -q "$PBF.tmp") == $(cut -d' ' -f1 "$PBF.md5.tmp") ]] || { rm -f "$PBF.tmp"; die "md5 mismatch on the extract"; }
    mv "$PBF.tmp" "$PBF"; mv "$PBF.md5.tmp" "$PBF.md5"
  fi
  local kind f
  for kind in green roads water residential; do
    f=$kind; [[ $kind == roads ]] && f=busy
    if [[ ! -f $AREAS/$f.geojson ]]; then
      say "area: $kind"
      zsh "$ROOT/pipeline/spikes/router-setup.sh" "$kind" "$KEY" "$PBF" >"$RIGDIR/areas-$kind.log" 2>&1 \
        || die "area $kind failed (see $RIGDIR/areas-$kind.log)"
    fi
  done
  local heap=2g
  [[ $(stat -f %z "$PBF") -gt 100000000 ]] && heap=4g
  say "importing the graph (heap $heap)"
  rm -rf "$GRAPH"
  local t1=$SECONDS
  # The service's import: the areas become encoded values (offlead_green ...).
  (cd "$ROOT/services/graphhopper" && "$JAVA_HOME/bin/java" -Xmx$heap -Xms1g \
    -Ddw.graphhopper.datareader.file="$PBF" \
    -Ddw.graphhopper.graph.location="$GRAPH" \
    -Ddw.graphhopper.offlead.areas.directory="$AREAS" \
    -cp "$GH_JAR" ext/OffleadImport.java import config.yml) >"$RIGDIR/import.log" 2>&1 || die "import failed (see $RIGDIR/import.log)"
  say "graph built: $(du -sh "$GRAPH" | cut -f1), import $((SECONDS - t1)) s, all steps $((SECONDS - t0)) s"
}

if [[ -f $GRAPH/properties ]]; then say "graph: reusing the existing one ($(du -sh "$GRAPH" | cut -f1))"; else build_graph; fi
if [[ $GRAPH_ONLY == 1 ]]; then exit 0; fi

# ---- 3. Start GraphHopper and the Worker ----------------------------------------
stop_all >/dev/null
say "starting GraphHopper on $GH_PORT"
(cd "$ROOT/services/graphhopper" && exec "$JAVA_HOME/bin/java" -Xmx3g -Xms512m \
  -Ddw.graphhopper.datareader.file="$PBF" \
  -Ddw.graphhopper.graph.location="$GRAPH" \
  "-Ddw.server.application_connectors[0].port=$GH_PORT" \
  "-Ddw.server.admin_connectors[0].port=$GH_ADMIN_PORT" \
  -jar "$GH_JAR" server config.yml) >"$RIGDIR/gh.log" 2>&1 &
for _ in $(seq 1 60); do
  [[ $(curl -s "http://localhost:$GH_PORT/health" || true) == OK ]] && break
  sleep 1
done
[[ $(curl -s "http://localhost:$GH_PORT/health" || true) == OK ]] || die "GraphHopper did not come up (see $RIGDIR/gh.log)"
say "GraphHopper OK"

# The ORS fallback key lives in the main checkout's git-ignored .dev.vars. It is
# copied (never printed) into this checkout's git-ignored one when missing.
WORKER_DIR=$ROOT/apps/worker
if [[ ! -f $WORKER_DIR/.dev.vars && -f $MAIN/apps/worker/.dev.vars ]]; then
  cp "$MAIN/apps/worker/.dev.vars" "$WORKER_DIR/.dev.vars"
fi
[[ -f $WORKER_DIR/.dev.vars ]] || say "no apps/worker/.dev.vars: GraphHopper only, no ORS fallback"
(cd "$ROOT" && pnpm --filter @offlead/worker db:migrate:local) >"$RIGDIR/migrate.log" 2>&1 \
  || die "local D1 migration failed (see $RIGDIR/migrate.log)"
say "starting the Worker on $WORKER_PORT"
(cd "$WORKER_DIR" && exec pnpm exec wrangler dev --ip 127.0.0.1 --port "$WORKER_PORT" \
  --inspector-port "$INSPECTOR_PORT" \
  --var "GRAPHHOPPER_URL:http://localhost:$GH_PORT" \
  --var "LIMITS_SECRET:rig-local-limits" --var "REPORTS_SECRET:rig-local-reports") \
  >"$RIGDIR/worker.log" 2>&1 &
for _ in $(seq 1 90); do
  [[ $(curl -s -o /dev/null -w '%{http_code}' "http://localhost:$WORKER_PORT/health" || true) == 200 ]] && break
  sleep 1
done
[[ $(curl -s -o /dev/null -w '%{http_code}' "http://localhost:$WORKER_PORT/health" || true) == 200 ]] \
  || die "Worker did not come up (see $RIGDIR/worker.log)"
say "Worker OK: $(curl -s "http://localhost:$WORKER_PORT/health")"

# ---- 4. Device: reverse and APK ----------------------------------------------
N=$("$ADB" devices | awk 'NR>1 && $2=="device"' | wc -l | tr -d ' ')
if [[ -z $SERIAL ]]; then
  [[ $N -ge 1 ]] || die "no adb device (Samsung: turn Auto Blocker off; see docs/evidence/RIG/README.md)"
  [[ $N -eq 1 ]] || die "$N devices attached: pass --serial or set ANDROID_SERIAL"
fi
adb_ reverse "tcp:$WORKER_PORT" "tcp:$WORKER_PORT" >/dev/null
say "adb reverse tcp:$WORKER_PORT set: the phone's http://localhost:$WORKER_PORT is this Mac's Worker"
if [[ $NO_APK == 1 ]]; then exit 0; fi

say "building the debug APK (web build with VITE_API_BASE and VITE_DEV_PAGES)"
# OFFLEAD_LOCAL_BUILD: a production build otherwise refuses a non-https API base (L-10).
export VITE_API_BASE="http://localhost:$WORKER_PORT" VITE_DEV_PAGES=true OFFLEAD_LOCAL_BUILD=1
(cd "$ROOT/apps/web" && pnpm exec tsc -p tsconfig.json && pnpm exec vite build && pnpm exec cap sync android) \
  >"$RIGDIR/web-build.log" 2>&1 || die "web build failed (see $RIGDIR/web-build.log)"
(cd "$ROOT/apps/web/android" && ./gradlew --console=plain assembleDebug) >"$RIGDIR/gradle.log" 2>&1 \
  || die "gradle failed (see $RIGDIR/gradle.log)"
APK=$ROOT/apps/web/android/app/build/outputs/apk/debug/app-debug.apk
adb_ install -r "$APK" >/dev/null
say "installed app.offlead; launching"
adb_ shell monkey -p app.offlead -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1 || true
say "ready. Stop with: scripts/device-rig.sh --stop"
