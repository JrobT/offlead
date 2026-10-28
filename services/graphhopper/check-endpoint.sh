#!/usr/bin/env bash
# Is the deployed endpoint really private? Run it from anywhere after a deploy,
# and again after any change to the proxy:
#
#   ./check-endpoint.sh https://gh.example.com "$GRAPHHOPPER_TOKEN"
#
# It expects: /health open; /route refused (401) without the token and with a wrong
# one; only /route and /health reachable; /route answering a round trip with the
# token. Without a token argument only the refusals are checked. Exit 0 = all pass.
# The probe point is Trafalgar Square, a public landmark; the Worker's own traffic
# is never replayed here.
set -uo pipefail

BASE=${1:?usage: check-endpoint.sh <base-url> [token]}
BASE=${BASE%/}
TOKEN=${2:-${GRAPHHOPPER_TOKEN:-}}
POINT_LON=${SMOKE_LON:--0.1281}
POINT_LAT=${SMOKE_LAT:-51.5080}
BODY=$(printf '{"profile":"foot_green_tuned","points":[[%s,%s]],"algorithm":"round_trip","round_trip.distance":2000,"round_trip.seed":1,"round_trip.points":4,"headings":[20],"ch.disable":true,"details":["road_class","road_environment"],"points_encoded":false,"instructions":false,"elevation":false}' "$POINT_LON" "$POINT_LAT")

fail=0
expect() { # name, wanted status, got status
  if [[ $2 == "$3" ]]; then printf 'ok    %s (%s)\n' "$1" "$3"; else printf 'FAIL  %s: wanted %s, got %s\n' "$1" "$2" "$3"; fail=1; fi
}
status() { curl -s -o /dev/null -m 30 -w '%{http_code}' "$@" || true; }

expect "GET /health, no token" 200 "$(status "$BASE/health")"
expect "POST /route, no token" 401 "$(status -X POST -H 'Content-Type: application/json' --data "$BODY" "$BASE/route")"
expect "POST /route, wrong token" 401 "$(status -X POST -H 'Content-Type: application/json' -H 'Authorization: Bearer not-the-token' --data "$BODY" "$BASE/route")"
expect "GET /info, no token" 404 "$(status "$BASE/info")"
if [[ -n $TOKEN ]]; then
  expect "GET /info, right token" 404 "$(status -H "Authorization: Bearer $TOKEN" "$BASE/info")"
  expect "GET /route, right token" 404 "$(status -H "Authorization: Bearer $TOKEN" "$BASE/route")"
  expect "POST /route, right token" 200 "$(status -X POST -H 'Content-Type: application/json' -H "Authorization: Bearer $TOKEN" --data "$BODY" "$BASE/route")"
else
  echo "skip  the token checks (no token given)"
fi
exit $fail
