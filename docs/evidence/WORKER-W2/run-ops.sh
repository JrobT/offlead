#!/usr/bin/env bash
# Two operational checks that change the local D1, so they run after the main
# transcript: the ORS budget failing closed when the counters cannot be read,
# and the daily cron deleting old reports. Needs `wrangler dev --test-scheduled`.
# Usage: ./run-ops.sh > curl-ops.txt
BASE=${BASE:-http://localhost:8793}
FAKE=${FAKE:-http://127.0.0.1:18793}
ORIGIN='http://localhost:5173'
WORKER_DIR=$(cd "$(dirname "$0")/../../../apps/worker" && pwd)
J=(-H 'Content-Type: application/json' -H "Origin: $ORIGIN")
d1() { ( cd "$WORKER_DIR" && pnpm exec wrangler d1 execute offlead --local "$@" 2>&1 | grep -v -E 'wrangler [0-9]|^─|update available|Resource location|To execute on your|Use --remote|^$|🌀|🚣' ); }
section() { printf '\n\n######## %s\n' "$1"; }

section "The budget fails closed"
echo "GraphHopper goes down, and the limit counters become unreadable (the table is dropped: every D1 query on it errors)."
curl -s -X POST "$FAKE/_mode" -d '{"gh":"fail"}' > /dev/null
d1 --command "DROP TABLE limit_counters" > /dev/null
echo
echo '--- a request for loops that are already cached (count 1, the start the transcript used): served, the per-subject limits fail open'
curl -s -o /tmp/w2-ops.json -w 'HTTP %{http_code}\n' -X POST "$BASE/loops" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.60' \
  -d '{"start":{"lat":51.4617,"lng":-0.1385},"targetMeters":3000,"count":1}'
jq -c '{cached, seeds: [.candidates[].seed]}' /tmp/w2-ops.json
rm -f /tmp/w2-ops.json
echo
echo '--- a request that needs ORS (GraphHopper is down): nothing is allowed, ORS is not called'
ORS_BEFORE=$(grep -c 'POST /ors' /private/tmp/claude-501/-Users-truteordare-code/f4d5bc3d-960c-4386-b304-72e8bc55a1ce/scratchpad/fake.log)
curl -s -D - -X POST "$BASE/loops" "${J[@]}" -H 'cf-connecting-ip: 203.0.113.61' \
  -d '{"start":{"lat":51.5301,"lng":-0.1219},"targetMeters":3000,"count":3}' | tr -d '\r' | grep -E '^(HTTP|Retry-After|\{)'
ORS_AFTER=$(grep -c 'POST /ors' /private/tmp/claude-501/-Users-truteordare-code/f4d5bc3d-960c-4386-b304-72e8bc55a1ce/scratchpad/fake.log)
echo "ORS requests received by the fake during this check: $((ORS_AFTER - ORS_BEFORE))"
echo
echo "restoring the table (migration 0003) and GraphHopper"
d1 --file migrations/0003_limits.sql > /dev/null
curl -s -X POST "$FAKE/_mode" -d '{"gh":"ok"}' > /dev/null

section "The daily cron deletes reports older than 90 days (wrangler dev --test-scheduled)"
echo "Three reports are inserted straight into the local D1: 200 days old, 100 days old and 1 day old."
NOW_MS=$(($(date +%s) * 1000))
DAY=86400000
for age in 200 100 1; do
  CREATED=$(( (NOW_MS / DAY - age) * DAY ))
  d1 --command "INSERT INTO offlead_reports (park_id, answer, created_at, install_hmac, ip_hmac, day) VALUES ('osm:r1290065', 'yes', $CREATED, 'cron-demo-$age', 'cron-demo-$age', date($CREATED / 1000, 'unixepoch'))" > /dev/null
done
echo
echo '--- before: reports by age (the earlier transcript reports are from today)'
d1 --command "SELECT (strftime('%s','now') * 1000 - created_at) / 86400000 AS age_days, count(*) AS reports FROM offlead_reports GROUP BY age_days ORDER BY age_days DESC" | jq -c '.[0].results[]'
echo
echo '--- trigger the cron'
curl -s -w '\nHTTP %{http_code}\n' "$BASE/cdn-cgi/handler/scheduled?cron=23+3+*+*+*"
sleep 1
echo
echo '--- what the Worker logged for the run (counts only)'
tr -d '\000' < /private/tmp/claude-501/-Users-truteordare-code/f4d5bc3d-960c-4386-b304-72e8bc55a1ce/scratchpad/wrangler-dev.log | grep -a 'cron daily-cleanup' | tail -1
echo
echo '--- after'
d1 --command "SELECT (strftime('%s','now') * 1000 - created_at) / 86400000 AS age_days, count(*) AS reports FROM offlead_reports GROUP BY age_days ORDER BY age_days DESC" | jq -c '.[0].results[]'
echo
echo "park_scores keep their totals (aggregates, nothing personal):"
d1 --command "SELECT park_id, yes, no, unsure FROM park_scores WHERE park_id = 'osm:r1290065'" | jq -c '.[0].results[]'
