#!/usr/bin/env bash
# Curl transcript against `wrangler dev --port 8793 --local` with fake upstreams
# (fake-upstreams.mjs on :18793). Usage: ./run-curl.sh > curl-transcript.txt
# London coordinates only; the fake ORS key is not a real key.
BASE=${BASE:-http://localhost:8793}
FAKE=${FAKE:-http://127.0.0.1:18793}
ORIGIN='http://localhost:5173'
HASH=$(printf 'a%.0s' $(seq 64))
HASH2=$(printf 'b%.0s' $(seq 64))
HASH3=$(printf 'c%.0s' $(seq 64))
WORKER_DIR=$(cd "$(dirname "$0")/../../../apps/worker" && pwd)
PARKS_SQL=$(cd "$(dirname "$0")/../../../pipeline/out" && pwd)/parks-gb-greater-london.sql
# Real London parks from the pipeline export (loaded into the local D1 beforehand).
PARK='osm:r1290065'        # Clapham Common
OS_PARK='os:49E9C6F4-BD09-A491-E063-8CCAA00A0EF3'

section() { printf '\n\n######## %s\n' "$1"; }

# req LABEL jq-filter curl-args...  (prints the command, the status, a few headers and the body)
req() {
  local label=$1 filter=$2
  shift 2
  printf '\n--- %s\n$ curl -s' "$label"
  local a
  for a in "$@"; do
    if [[ $a =~ ^[A-Za-z0-9_./:=@%+,?\&-]+$ ]]; then printf ' %s' "$a"; else printf " '%s'" "$a"; fi
  done
  printf '\n'
  local hdr body
  hdr=$(mktemp) body=$(mktemp)
  curl -s -D "$hdr" -o "$body" "$@"
  grep -i -E '^(HTTP/|retry-after|access-control-allow-origin|access-control-allow-methods|access-control-allow-headers|cache-control|content-type)' "$hdr" | tr -d '\r'
  if [ -s "$body" ]; then jq -c "$filter" "$body" 2>/dev/null || cat "$body"; fi
  echo
  rm -f "$hdr" "$body"
}

J=(-H 'Content-Type: application/json' -H "Origin: $ORIGIN")
LOOP_SUMMARY='{cached, candidates: [.candidates[] | {seed, distanceMeters, durationSeconds, points: (.coordinates|length), wayKinds}]} | if (.candidates|length) > 3 then .candidates |= .[0:3] + [{more: "..."}] else . end'
ERR='.'

section "health"
req "GET /health" "$ERR" "$BASE/health"

section "POST /loops: GraphHopper first (fake GraphHopper answers; ORS is not called)"
req "3 candidates, start in Clapham" "$LOOP_SUMMARY" -X POST "$BASE/loops" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.11' \
  -d '{"start":{"lat":51.461734,"lng":-0.138529},"targetMeters":3000,"count":3,"installHash":"'"$HASH"'"}'
req "same request again: served from the per-seed cache (cached: true)" "$LOOP_SUMMARY" -X POST "$BASE/loops" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.11' \
  -d '{"start":{"lat":51.4619,"lng":-0.1388},"targetMeters":3040,"count":3,"installHash":"'"$HASH"'"}'

section "POST /loops: request checks (each from its own IP, so the per-minute limiter stays out of the way)"
req "415: text/plain" "$ERR" -X POST "$BASE/loops" -H 'Content-Type: text/plain' -H "Origin: $ORIGIN" -H 'cf-connecting-ip: 203.0.113.12' \
  -d '{"start":{"lat":51.46,"lng":-0.13},"targetMeters":3000}'
req "403: foreign Origin" "$ERR" -X POST "$BASE/loops" -H 'Content-Type: application/json' -H 'Origin: https://evil.example' -H 'cf-connecting-ip: 203.0.113.12' \
  -d '{"start":{"lat":51.46,"lng":-0.13},"targetMeters":3000}'
req "400: latitude out of range" "$ERR" -X POST "$BASE/loops" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.12' \
  -d '{"start":{"lat":95,"lng":-0.13},"targetMeters":3000}'
req "400: count above 8" "$ERR" -X POST "$BASE/loops" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.12' \
  -d '{"start":{"lat":51.46,"lng":-0.13},"targetMeters":3000,"count":9}'
req "400: start outside the UK (Paris)" "$ERR" -X POST "$BASE/loops" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.12' \
  -d '{"start":{"lat":48.8566,"lng":2.3522},"targetMeters":3000}'
req "400: start outside the UK (New York)" "$ERR" -X POST "$BASE/loops" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.12' \
  -d '{"start":{"lat":40.7128,"lng":-74.006},"targetMeters":3000}'
printf '{"start":{"lat":51.46,"lng":-0.13},"targetMeters":3000,"pad":"%s"}' "$(printf 'x%.0s' $(seq 3000))" > /tmp/w2-big.json
req "413: body over 2 KB" "$ERR" -X POST "$BASE/loops" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.12' --data-binary @/tmp/w2-big.json
rm -f /tmp/w2-big.json
req "CORS preflight" "$ERR" -X OPTIONS "$BASE/loops" -H "Origin: $ORIGIN" -H 'Access-Control-Request-Method: POST' -H 'Access-Control-Request-Headers: content-type'

section "POST /loops: per-minute limiter (Workers Rate Limiting binding, 6 a minute per IP)"
for i in 1 2 3 4 5 6 7; do
  printf 'request %s -> ' "$i"
  curl -s -o /dev/null -w '%{http_code}\n' -X POST "$BASE/loops" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.13' \
    -d '{"start":{"lat":51.4617,"lng":-0.1385},"targetMeters":3000,"count":1}'
done

section "GET /geocode (postcodes.io; the fake answers SW4 0AA)"
req "SW4 0AA" "$ERR" "$BASE/geocode?q=SW4%200AA" -H "Origin: $ORIGIN" -H 'cf-connecting-ip: 203.0.113.14'
req "lowercase, no space (same cache entry)" "$ERR" "$BASE/geocode?q=sw40aa" -H "Origin: $ORIGIN" -H 'cf-connecting-ip: 203.0.113.14'
req "unknown postcode: 404 not_found" "$ERR" "$BASE/geocode?q=SW4%200AB" -H "Origin: $ORIGIN" -H 'cf-connecting-ip: 203.0.113.14'
req "terminated postcode (no position): 404" "$ERR" "$BASE/geocode?q=SW9%209ZZ" -H "Origin: $ORIGIN" -H 'cf-connecting-ip: 203.0.113.14'
req "not a postcode: 400" "$ERR" "$BASE/geocode?q=Clapham%20Common" -H "Origin: $ORIGIN" -H 'cf-connecting-ip: 203.0.113.14'
req "injection attempt: 400" "$ERR" "$BASE/geocode?q=SW4%200AA/../admin" -H "Origin: $ORIGIN" -H 'cf-connecting-ip: 203.0.113.14'
req "missing q: 400" "$ERR" "$BASE/geocode" -H "Origin: $ORIGIN" -H 'cf-connecting-ip: 203.0.113.14'
req "403: foreign Origin" "$ERR" "$BASE/geocode?q=SW4%200AA" -H 'Origin: https://evil.example' -H 'cf-connecting-ip: 203.0.113.14'

section "POST /route-home: GraphHopper first"
req "walk home" '{distanceMeters, durationSeconds, points: (.coordinates|length)}' -X POST "$BASE/route-home" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.15' \
  -d '{"from":{"lat":51.470912,"lng":-0.151377},"to":{"lat":51.461734,"lng":-0.138529}}'
req "400: missing to" "$ERR" -X POST "$BASE/route-home" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.15' -d '{"from":{"lat":51.47,"lng":-0.15}}'
req "400: more than 50 km apart" "$ERR" -X POST "$BASE/route-home" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.15' \
  -d '{"from":{"lat":52.6,"lng":-0.15},"to":{"lat":51.46,"lng":-0.13}}'
req "400: from outside the UK (Paris)" "$ERR" -X POST "$BASE/route-home" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.15' \
  -d '{"from":{"lat":48.8566,"lng":2.3522},"to":{"lat":51.461734,"lng":-0.138529}}'
req "415: text/plain" "$ERR" -X POST "$BASE/route-home" -H 'Content-Type: text/plain' -H "Origin: $ORIGIN" -H 'cf-connecting-ip: 203.0.113.15' \
  -d '{"from":{"lat":51.47,"lng":-0.15},"to":{"lat":51.46,"lng":-0.13}}'
req "403: foreign Origin" "$ERR" -X POST "$BASE/route-home" -H 'Content-Type: application/json' -H 'Origin: https://evil.example' -H 'cf-connecting-ip: 203.0.113.15' \
  -d '{"from":{"lat":51.47,"lng":-0.15},"to":{"lat":51.46,"lng":-0.13}}'

section "POST /reports (only parks from the pipeline; the Worker never sees a park position from the client)"
R1='{"parkId":"'"$PARK"'","answer":"yes","installHash":"'"$HASH"'"}'
req "201: first report, for Clapham Common" "$ERR" -X POST "$BASE/reports" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.16' -d "$R1"
req "409: same park, same install, same day" "$ERR" -X POST "$BASE/reports" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.99' -d "$R1"
req "409: ballot stuffing, a fresh install hash from the same IP address" "$ERR" -X POST "$BASE/reports" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.16' \
  -d '{"parkId":"'"$PARK"'","answer":"no","installHash":"'"$HASH2"'"}'
req "201: the same address on another park (an OS Greenspace site)" "$ERR" -X POST "$BASE/reports" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.16' \
  -d '{"parkId":"'"$OS_PARK"'","answer":"yes","installHash":"'"$HASH2"'"}'
req "201: another install from another address, same park (no)" "$ERR" -X POST "$BASE/reports" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.17' \
  -d '{"parkId":"'"$PARK"'","answer":"no","installHash":"'"$HASH2"'"}'
req "201: a third install (unsure): the park now has 3 reports" "$ERR" -X POST "$BASE/reports" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.18' \
  -d '{"parkId":"'"$PARK"'","answer":"unsure","installHash":"'"$HASH3"'"}'
req "404: a well-formed park id that is not in the parks table" "$ERR" -X POST "$BASE/reports" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.19' \
  -d '{"parkId":"osm:w999999999","answer":"yes","installHash":"'"$HASH"'"}'
req "400: a free-form park id" "$ERR" -X POST "$BASE/reports" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.19' \
  -d '{"parkId":"park-clapham-common","answer":"yes","installHash":"'"$HASH"'"}'
req "400: SQL in the park id" "$ERR" -X POST "$BASE/reports" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.19' \
  -d '{"parkId":"osm:w1'"'"'); DROP TABLE parks; --","answer":"yes","installHash":"'"$HASH"'"}'
req "400: unknown answer" "$ERR" -X POST "$BASE/reports" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.19' \
  -d '{"parkId":"'"$PARK"'","answer":"maybe","installHash":"'"$HASH"'"}'
req "400: malformed installHash" "$ERR" -X POST "$BASE/reports" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.19' \
  -d '{"parkId":"'"$PARK"'","answer":"yes","installHash":"abc"}'
req "415: text/plain" "$ERR" -X POST "$BASE/reports" -H 'Content-Type: text/plain' -H "Origin: $ORIGIN" -d "$R1"
req "403: foreign Origin" "$ERR" -X POST "$BASE/reports" -H 'Content-Type: application/json' -H 'Origin: https://evil.example' -d "$R1"
echo
echo "20 a day per install hash (one hash, 20 different parks, each from its own IP):"
HASH4=$(printf 'd%.0s' $(seq 64))
LIMIT_PARKS=($(grep -o "VALUES ('osm:w[0-9]*'" "$PARKS_SQL" | sed "s/VALUES ('//; s/'//" | head -22))
for i in $(seq 1 20); do
  printf '%s ' "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/reports" "${J[@]}" -H "cf-connecting-ip: 192.0.2.$i" \
    -d '{"parkId":"'"${LIMIT_PARKS[$((i - 1))]}"'","answer":"yes","installHash":"'"$HASH4"'"}')"
done
echo
req "the 21st, in full: the per-minute binding (20 a minute per install hash) answers first, Retry-After 60" "$ERR" -X POST "$BASE/reports" "${J[@]}" -H 'cf-connecting-ip: 192.0.2.98' \
  -d '{"parkId":"'"${LIMIT_PARKS[20]}"'","answer":"yes","installHash":"'"$HASH4"'"}'
echo "(waiting 61 s for the per-minute window; the daily D1 limit is what answers next)"
sleep 61
req "the 22nd, a minute later: the D1 daily limit (Retry-After is seconds to the end of the UTC day)" "$ERR" -X POST "$BASE/reports" "${J[@]}" -H 'cf-connecting-ip: 192.0.2.99' \
  -d '{"parkId":"'"${LIMIT_PARKS[21]}"'","answer":"yes","installHash":"'"$HASH4"'"}'

section "GET /park-scores (joined to the parks table)"
req "bbox around Clapham: Clapham Common has 3 reports, the OS site 1" "$ERR" "$BASE/park-scores?bbox=-0.2,51.4,-0.1,51.5" -H "Origin: $ORIGIN" -H 'cf-connecting-ip: 203.0.113.19'
req "bbox over Manchester: nothing" "$ERR" "$BASE/park-scores?bbox=-2.3,53.4,-2.2,53.5" -H "Origin: $ORIGIN" -H 'cf-connecting-ip: 203.0.113.19'
req "400: bbox min above max" "$ERR" "$BASE/park-scores?bbox=-0.1,51.4,-0.2,51.5" -H "Origin: $ORIGIN" -H 'cf-connecting-ip: 203.0.113.19'
req "400: bbox wider than 1 degree" "$ERR" "$BASE/park-scores?bbox=-3,51.4,-0.1,51.5" -H "Origin: $ORIGIN" -H 'cf-connecting-ip: 203.0.113.19'
req "400: three numbers" "$ERR" "$BASE/park-scores?bbox=1,2,3" -H "Origin: $ORIGIN" -H 'cf-connecting-ip: 203.0.113.19'
req "403: foreign Origin" "$ERR" "$BASE/park-scores?bbox=-0.2,51.4,-0.1,51.5" -H 'Origin: https://evil.example'

section "POST /events"
req "202: a batch" "$ERR" -X POST "$BASE/events" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.20' \
  -d '{"installHash":"'"$HASH"'","events":[{"name":"app_open"},{"name":"app_open"},{"name":"loops_shown","dim":"3","value":1200},{"name":"walk_completed","dim":"40-60min"}]}'
req "202: second install, same day" "$ERR" -X POST "$BASE/events" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.21' \
  -d '{"installHash":"'"$HASH2"'","events":[{"name":"app_open"}]}'
req "400: a coordinate as a dimension" "$ERR" -X POST "$BASE/events" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.20' \
  -d '{"installHash":"'"$HASH"'","events":[{"name":"app_open","dim":"51.4617,-0.1385"}]}'
req "400: unknown event name" "$ERR" -X POST "$BASE/events" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.20' \
  -d '{"installHash":"'"$HASH"'","events":[{"name":"page_view"}]}'
req "400: 51 events" "$ERR" -X POST "$BASE/events" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.20' \
  -d '{"installHash":"'"$HASH"'","events":['"$(printf '{"name":"app_open"},%.0s' $(seq 50))"'{"name":"app_open"}]}'
req "415: text/plain" "$ERR" -X POST "$BASE/events" -H 'Content-Type: text/plain' -H "Origin: $ORIGIN" -d '{"installHash":"'"$HASH"'","events":[{"name":"app_open"}]}'
req "403: foreign Origin" "$ERR" -X POST "$BASE/events" -H 'Content-Type: application/json' -H 'Origin: https://evil.example' -d '{"installHash":"'"$HASH"'","events":[{"name":"app_open"}]}'
echo
echo "200 events a day per install hash: four batches of 50, then the 5th is refused:"
HASH5=$(printf 'e%.0s' $(seq 64))
FIFTY='{"installHash":"'"$HASH5"'","events":['"$(printf '{"name":"app_open"},%.0s' $(seq 49))"'{"name":"app_open"}]}'
for i in 1 2 3 4; do
  printf '%s ' "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/events" "${J[@]}" -H "cf-connecting-ip: 192.0.2.1$i" -d "$FIFTY")"
done
echo
req "the 5th batch, in full: 429 from the D1 daily limit (Retry-After is seconds to the end of the UTC day)" "$ERR" -X POST "$BASE/events" "${J[@]}" -H 'cf-connecting-ip: 192.0.2.15' -d "$FIFTY"

section "Fallback: GraphHopper goes down (the fake now answers 503), a different area so nothing is cached"
curl -s -X POST "$FAKE/_mode" -d '{"gh":"fail"}' > /dev/null
req "POST /loops (count 8) falls back to ORS: at most 4 candidates, with ORS wayKinds" "$LOOP_SUMMARY" -X POST "$BASE/loops" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.30' \
  -d '{"start":{"lat":51.5014,"lng":-0.1419},"targetMeters":3000,"count":8}'
req "POST /route-home falls back to ORS" '{distanceMeters, durationSeconds, points: (.coordinates|length)}' -X POST "$BASE/route-home" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.31' \
  -d '{"from":{"lat":51.470912,"lng":-0.151377},"to":{"lat":51.461734,"lng":-0.138529}}'

section "Daily ORS budget: the counter is set to 1,798 of 1,800 (4 left)"
( cd "$WORKER_DIR" && pnpm exec wrangler d1 execute offlead --local --command "UPDATE limit_counters SET count = 1798 WHERE key LIKE 'ors:%'" > /dev/null 2>&1 )
req "503 upstream_busy: 3 ORS calls are needed and 2 are left (GraphHopper is down, its breaker is open)" "$ERR" -X POST "$BASE/loops" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.32' \
  -d '{"start":{"lat":51.5154,"lng":-0.1419},"targetMeters":3000,"count":3}'
req "200: /route-home takes one of the last 2 calls (GraphHopper is skipped, its breaker is open)" '{distanceMeters}' -X POST "$BASE/route-home" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.33' \
  -d '{"from":{"lat":51.470912,"lng":-0.151377},"to":{"lat":51.461734,"lng":-0.138529}}'
req "200: and the other" '{distanceMeters}' -X POST "$BASE/route-home" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.34' \
  -d '{"from":{"lat":51.470912,"lng":-0.151377},"to":{"lat":51.461734,"lng":-0.138529}}'
req "503 upstream_busy: the budget is gone" "$ERR" -X POST "$BASE/route-home" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.35' \
  -d '{"from":{"lat":51.470912,"lng":-0.151377},"to":{"lat":51.461734,"lng":-0.138529}}'
curl -s -X POST "$FAKE/_mode" -d '{"gh":"ok"}' > /dev/null
