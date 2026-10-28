#!/usr/bin/env bash
# Weekly data update for the compose deployment: build a new graph in a one-off
# container (it is smoke-tested and swapped in atomically), restart the server on
# it, wait for it to be healthy, and roll back to the previous graph if it is not.
#
#   ./update.sh                                  the UK
#   ./update.sh --region europe/united-kingdom/england/greater-london
#
# Run it from cron or a systemd timer (README.md, "Weekly update"). Exit status
# is non-zero when the update failed; the live server is then still on the old graph.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

say() { printf '[update] %s\n' "$*"; }
healthy() {
  local id
  id=$(docker compose ps -q graphhopper)
  [[ -n $id ]] || return 1
  for _ in $(seq 1 60); do
    [[ $(docker inspect -f '{{.State.Health.Status}}' "$id" 2>/dev/null) == healthy ]] && return 0
    sleep 5
  done
  return 1
}

say "building the new graph"
docker compose run --rm graphhopper build-graph "$@"
say "restarting GraphHopper on it"
docker compose restart graphhopper
if healthy; then
  say "healthy: update done"
else
  say "NOT healthy after the restart: rolling back"
  docker compose run --rm graphhopper build-graph --rollback
  docker compose restart graphhopper
  healthy || say "still not healthy: look at 'docker compose logs graphhopper'"
  exit 1
fi
