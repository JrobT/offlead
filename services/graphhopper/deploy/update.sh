#!/usr/bin/env bash
# Weekly data update for the compose deployment: build a new graph in a one-off
# container (it is smoke-tested and swapped in atomically), restart the server on
# it, wait for it to be healthy, and then record it as the last good release; if
# it is not healthy, roll back to the last good release (and delete the new one).
#
# A rollback goes only to a release a server with the same code fingerprint was
# healthy on (build-graph.sh, releases.sh): after an image change an older graph
# may not load. When the last good release was served by another image and that
# image is still here, it is tagged as the service's image again and the server
# goes back to the pair that worked; the new image is kept as <name>-failed.
# Otherwise it says so loudly and leaves the server as it is (docs/runbook.md,
# "GraphHopper on Oracle").
#
#   ./update.sh                                  the UK
#   ./update.sh --region europe/united-kingdom/england/greater-london
#
# Run it from cron or a systemd timer (README.md, "Scheduling it"), and for the
# first graph too (then `docker compose up -d` starts Caddy). Exit status is
# non-zero when the update failed; the live server is then on the last good graph,
# unless a line starting "!!!" says otherwise.
#
# Memory. The build has its own heaps and its own container limit, read from
# .env (a variable set in the shell wins, as it does for compose):
#   IMPORT_XMX, AREAS_XMX  the build's heaps (unset: build-graph.sh's defaults)
#   GH_BUILD_MEM_LIMIT     the build container's memory limit (default: GH_MEM_LIMIT)
#   GH_MEM_LIMIT           the live server's limit (default 4500m, as in docker-compose.yml)
#   BUILD_STOPS_SERVER     auto (default): stop the live server during the build when
#                          GH_MEM_LIMIT + GH_BUILD_MEM_LIMIT + HOST_RESERVE is more than
#                          the machine's memory; 1: always; 0: never
#   HOST_RESERVE           memory kept for the system, Docker and Caddy (default 1g)
#   HOST_MEM               the machine's memory (default: MemTotal in /proc/meminfo)
#   HEALTH_TIMEOUT         seconds to wait for a healthy server (default 600)
# While the server is stopped the Worker uses openrouteservice, and Caddy answers
# /health with 502. The server is started again whatever happens, a failed build
# included.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

say() { printf '[update] %s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
die() { say "ERROR: $*" >&2; exit 1; }

# A setting: the shell's value, else the last KEY=value line of .env (compose's
# format: optional quotes, ` #` starts a comment after an unquoted value), else $2.
setting() {
  local key=$1 v=''
  if [[ -n ${!key:-} ]]; then printf '%s' "${!key}"; return; fi
  [[ -f .env ]] && v=$(sed -n "s/^[[:space:]]*$key[[:space:]]*=[[:space:]]*//p" .env | tail -n 1)
  v=${v%$'\r'}
  case $v in
    \"*) v=${v#\"} && v=${v%%\"*} ;;
    \'*) v=${v#\'} && v=${v%%\'*} ;;
    *) v=$(sed -e 's/[[:space:]][[:space:]]*#.*$//' -e 's/[[:space:]]*$//' <<<"$v") ;;
  esac
  printf '%s' "${v:-${2:-}}"
}

# A size as Docker and Java write it (14g, 4500m, 21G, 1.5g, 512mb, bytes) in MiB.
to_mb() {
  awk -v s="$1" 'BEGIN {
    s = tolower(s); sub(/b$/, "", s)
    if (s !~ /^[0-9]+(\.[0-9]+)?[kmgt]?$/) exit 1
    u = substr(s, length(s)); n = s + 0
    f = u == "k" ? 1 / 1024 : u == "m" ? 1 : u == "g" ? 1024 : u == "t" ? 1048576 : 1 / 1048576
    printf "%d\n", n * f
  }'
}
size_mb() { to_mb "$2" || die "$1=$2 is not a size (write it like 14g or 4500m)"; }

healthy() {
  local id deadline=$((SECONDS + ${1:-$HEALTH_TIMEOUT}))
  while :; do
    id=$(docker compose ps -q graphhopper)
    [[ -n $id && $(docker inspect -f '{{.State.Health.Status}}' "$id" 2>/dev/null) == healthy ]] && return 0
    ((SECONDS < deadline)) || return 1
    sleep 5
  done
}

# Records the release the healthy live server runs as the last good one, with the
# fingerprint of the image that container runs (so from inside it; a container from
# before --mark-good existed cannot, and then a one-off container of the current image does).
mark_good() {
  docker compose exec -T graphhopper ./entrypoint.sh build-graph --mark-good 2>/dev/null ||
    docker compose run --rm graphhopper build-graph --mark-good
}

recreate() { docker compose up -d --force-recreate graphhopper; }
image_of() { docker inspect -f "{{$1}}" "$2" 2>/dev/null || true; }

# ---- the memory plan ----------------------------------------------------------
HEALTH_TIMEOUT=$(setting HEALTH_TIMEOUT 600)
LIVE_LIMIT=$(setting GH_MEM_LIMIT 4500m)
BUILD_LIMIT=$(setting GH_BUILD_MEM_LIMIT "$LIVE_LIMIT")
STOPS=$(setting BUILD_STOPS_SERVER auto)
live_mb=$(size_mb GH_MEM_LIMIT "$LIVE_LIMIT")
build_mb=$(size_mb GH_BUILD_MEM_LIMIT "$BUILD_LIMIT")
reserve_mb=$(size_mb HOST_RESERVE "$(setting HOST_RESERVE 1g)")
host=$(setting HOST_MEM)
if [[ -n $host ]]; then host_mb=$(size_mb HOST_MEM "$host")
else host_mb=$(awk '/^MemTotal:/ { printf "%d\n", $2 / 1024 }' /proc/meminfo 2>/dev/null || true); fi
[[ -n $host_mb ]] || die "cannot read the machine's memory: set HOST_MEM (e.g. HOST_MEM=24g)"

# Each heap the build runs (one at a time) needs room in the build's container
# for the JVM around it: 1 GB at least. Unset heaps are build-graph.sh's UK defaults.
for pair in "IMPORT_XMX=$(setting IMPORT_XMX 8g)" "AREAS_XMX=$(setting AREAS_XMX 12g)" "SMOKE_XMX=$(setting SMOKE_XMX 3g)"; do
  heap_mb=$(size_mb "${pair%%=*}" "${pair#*=}")
  ((heap_mb + 1024 <= build_mb)) ||
    die "${pair} does not fit in GH_BUILD_MEM_LIMIT=$BUILD_LIMIT (the heap plus 1 GB for the JVM): raise the limit or lower the heap"
done

need_mb=$((live_mb + build_mb + reserve_mb))
case $STOPS in
  1 | yes | true) stop=1 ;;
  0 | no | false) stop=0 ;;
  auto) stop=$((need_mb > host_mb ? 1 : 0)) ;;
  *) die "BUILD_STOPS_SERVER must be auto, 1 or 0 (it is '$STOPS')" ;;
esac
say "memory: live server $LIVE_LIMIT + build $BUILD_LIMIT + reserve = $need_mb MB; the machine has $host_mb MB"
if ((stop == 0 && need_mb > host_mb)); then
  say "WARNING: BUILD_STOPS_SERVER=0 but the server and the build do not fit together; the kernel may kill one of them"
fi
if ((stop == 1 && build_mb + reserve_mb > host_mb)); then
  say "WARNING: GH_BUILD_MEM_LIMIT=$BUILD_LIMIT alone is more than the machine has"
fi

# ---- the last good release: the live one, when it is healthy now ----------------
if [[ -n $(docker compose ps -q graphhopper) ]] && healthy 0; then
  say "the live server is healthy: recording its release as the last good one"
  mark_good || say "WARNING: could not record the last good release"
fi
# The image the server ran before this update, to go back to if the new one fails.
OLD_CID=$(docker compose ps -aq graphhopper)
OLD_IMAGE='' IMAGE_NAME=''
if [[ -n $OLD_CID ]]; then
  OLD_IMAGE=$(image_of .Image "$OLD_CID")
  IMAGE_NAME=$(image_of .Config.Image "$OLD_CID")
fi

# ---- build (with the live server stopped if it does not fit beside it) --------
STOPPED=0
start_again() {
  local rc=$?
  if ((STOPPED)); then
    say "starting GraphHopper again on the graph it had (it was stopped for the build)"
    if docker compose start graphhopper && healthy; then say "healthy on the old graph"
    else say "NOT healthy: look at 'docker compose logs graphhopper'"; fi
  fi
  exit "$rc"
}
trap start_again EXIT
trap 'exit 130' INT TERM

if ((stop)) && [[ -n $(docker compose ps -q graphhopper) ]]; then
  say "stopping GraphHopper for the build (the Worker uses openrouteservice meanwhile)"
  STOPPED=1
  docker compose stop graphhopper
fi

say "building the new graph (container limit $BUILD_LIMIT)"
# The shell's GH_MEM_LIMIT wins over .env, so the one-off container gets the build's
# limit; the server's own container and its limit are left alone.
if ! GH_MEM_LIMIT=$BUILD_LIMIT docker compose run --rm graphhopper build-graph "$@"; then
  die "the build failed; the live graph is unchanged"
fi

# A new container, not a restart: the server must run the image that built the
# graph (the models and the graph's encoded values go together; a container made
# from an older image cannot read a graph from a newer one, docs/evidence/GH-EV).
if [[ -n $(docker compose ps -aq graphhopper) ]]; then
  say "restarting GraphHopper on it (a new container from the current image)"
else
  say "starting GraphHopper on it (the first graph; then 'docker compose up -d' for Caddy)"
fi
recreate
STOPPED=0 # running again: from here on a failure is a rollback, not a restart
if healthy; then
  mark_good || say "WARNING: healthy, but the release was not recorded as the last good one (the next update records it)"
  say "healthy: update done"
  exit 0
fi

say "NOT healthy after the restart: rolling back to the last good release"
rc=0
docker compose run --rm graphhopper build-graph --rollback || rc=$?
NEW_IMAGE=$(image_of .Image "$(docker compose ps -aq graphhopper)")
if ((rc == 4)) && [[ -n $OLD_IMAGE && -n $IMAGE_NAME && $OLD_IMAGE != "$NEW_IMAGE" ]] &&
  docker image inspect "$OLD_IMAGE" >/dev/null 2>&1; then
  # The last good release was served by the image before this one: go back to both.
  failed_tag=${IMAGE_NAME%:*}-failed
  [[ ${IMAGE_NAME##*/} == *:* ]] || failed_tag=$IMAGE_NAME-failed
  say "!!! the new image cannot go back to the last good graph: going back to the previous image as well"
  say "!!! $IMAGE_NAME is the previous image again ($OLD_IMAGE); the new one is kept as $failed_tag ($NEW_IMAGE)"
  [[ -z $NEW_IMAGE ]] || docker tag "$NEW_IMAGE" "$failed_tag"
  docker tag "$OLD_IMAGE" "$IMAGE_NAME"
  rc=0
  docker compose run --rm graphhopper build-graph --rollback || rc=$?
  if ((rc != 0)) && [[ -n $NEW_IMAGE ]]; then
    say "!!! the previous image refused the rollback too: $IMAGE_NAME is the new image again"
    docker tag "$NEW_IMAGE" "$IMAGE_NAME"
  fi
fi
case $rc in
  0)
    recreate
    if healthy; then say "healthy on the last good release; the update FAILED (look at 'docker compose logs graphhopper' for why the new one was not)"
    else say "STILL NOT healthy on the last good release: look at 'docker compose logs graphhopper'"; fi
    ;;
  3) say "!!! NOTHING TO ROLL BACK TO: the server stays on the new release, unhealthy (docs/runbook.md, \"GraphHopper on Oracle\")" ;;
  4) say "!!! ROLLBACK REFUSED: the last good release was served by another image, and there is no previous image here to go back to; the server stays on the new release, unhealthy (docs/runbook.md, \"GraphHopper on Oracle\")" ;;
  *) say "!!! the rollback failed (exit $rc): look at the output above" ;;
esac
exit 1
