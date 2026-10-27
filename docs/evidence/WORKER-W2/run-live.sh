#!/usr/bin/env bash
# Live smoke through `wrangler dev --port 8793 --local` with the real ORS key
# (read by wrangler from .dev.vars, never printed) and no GRAPHHOPPER_URL, so
# ORS answers. Exactly 3 ORS calls (2 loops + 1 route-home) and 1 postcodes.io
# call. London coordinates only. Usage: ./run-live.sh > curl-live.txt
BASE=${BASE:-http://localhost:8793}
J=(-H 'Content-Type: application/json' -H 'Origin: http://localhost:5173')

echo '--- POST /loops, count 2, London start, 3 km (2 live ORS calls)'
curl -s -X POST "$BASE/loops" "${J[@]}" \
  -d '{"start":{"lat":51.4617,"lng":-0.1385},"targetMeters":3000,"count":2}' \
  | jq -c '{cached, candidates: [.candidates[] | {seed, distanceMeters, durationSeconds, points: (.coordinates|length), wayKinds: (.wayKinds // "none") }]}'
echo
echo '--- the same request again (served from the Cache API, no ORS call)'
curl -s -X POST "$BASE/loops" "${J[@]}" \
  -d '{"start":{"lat":51.4617,"lng":-0.1385},"targetMeters":3000,"count":2}' | jq -c '{cached, seeds: [.candidates[].seed]}'
echo
echo '--- POST /route-home (1 live ORS call; GraphHopper is not configured)'
curl -s -X POST "$BASE/route-home" "${J[@]}" \
  -d '{"from":{"lat":51.4709,"lng":-0.1514},"to":{"lat":51.4617,"lng":-0.1385}}' \
  | jq -c '{distanceMeters, durationSeconds, points: (.coordinates|length)}'
echo
echo '--- GET /geocode?q=SW4 0AA (live postcodes.io, no key)'
curl -s "$BASE/geocode?q=SW4%200AA" -H 'Origin: http://localhost:5173' | jq -c .
