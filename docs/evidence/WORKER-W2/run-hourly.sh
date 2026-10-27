#!/usr/bin/env bash
# The 30-an-hour limit per install hash, slowly: the per-minute binding allows
# only 6 requests a minute per install hash, so this sends 6, waits 61 s, and
# repeats until the 31st. count=1 and a cached start, so ORS/GraphHopper are
# barely touched. Usage: ./run-hourly.sh > curl-hourly-limit.txt
BASE=${BASE:-http://localhost:8793}
HASH=$(printf 'f%.0s' $(seq 64))
body='{"start":{"lat":51.4617,"lng":-0.1385},"targetMeters":3000,"count":1,"installHash":"'"$HASH"'"}'
echo "30 allowed per install hash per hour; one hash, one IP, 6 requests a minute:"
n=0
for batch in 1 2 3 4 5 6; do
  for i in 1 2 3 4 5 6; do
    n=$((n + 1))
    printf 'request %2s -> ' "$n"
    curl -s -D /dev/stdout -o /dev/null -X POST "$BASE/loops" -H 'Content-Type: application/json' -H 'Origin: http://localhost:5173' \
      -H 'cf-connecting-ip: 203.0.113.50' -d "$body" | tr -d '\r' | grep -i -E '^(HTTP/|retry-after)' | paste -sd' ' -
    [ $n -ge 31 ] && break
  done
  [ $n -ge 31 ] && break
  echo "(waiting 61 s for the per-minute window)"
  sleep 61
done
echo
echo "the 31st request, in full:"
curl -s -D /dev/stdout -X POST "$BASE/loops" -H 'Content-Type: application/json' -H 'Origin: http://localhost:5173' \
  -H 'cf-connecting-ip: 203.0.113.50' -d "$body" | tr -d '\r' | grep -i -E '^(HTTP/|retry-after|\{)'
