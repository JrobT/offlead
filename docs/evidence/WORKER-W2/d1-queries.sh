#!/usr/bin/env bash
# What the local D1 holds after the curl transcript. Usage: ./d1-queries.sh > d1-after-calls.txt
cd "$(dirname "$0")/../../../apps/worker" || exit 1
q() {
  printf '\n--- %s\n$ wrangler d1 execute offlead --local --command "%s"\n' "$1" "$2"
  pnpm exec wrangler d1 execute offlead --local --command "$2" 2>&1 | grep -v -E 'wrangler [0-9]|^─|update available|Resource location|To execute on your|Use --remote|^$|🌀|🚣' | jq -c '.[0].results[]' 2>/dev/null
}
q "parks: loaded from the pipeline export of the London build (pipeline/parks-export.ts)" \
  "SELECT count(*) AS parks, sum(name IS NOT NULL) AS named FROM parks"
q "parks: Clapham Common" \
  "SELECT park_id, lat, lng, name FROM parks WHERE park_id = 'osm:r1290065'"
q "offlead_reports: HMACs, never the install hash or the IP address; created_at is 00:00 UTC of the day" \
  "SELECT id, park_id, answer, substr(install_hmac, 1, 16) AS install_hmac_start, length(install_hmac) AS install_len, substr(ip_hmac, 1, 8) AS ip_hmac_start, datetime(created_at / 1000, 'unixepoch') AS created_at, day FROM offlead_reports WHERE park_id IN ('osm:r1290065', 'os:49E9C6F4-BD09-A491-E063-8CCAA00A0EF3') ORDER BY id"
q "offlead_reports: any row that holds a raw install hash or IP address (must be 0)" \
  "SELECT count(*) AS leaks FROM offlead_reports WHERE install_hmac LIKE 'aaaaaaaa%' OR install_hmac LIKE 'bbbbbbbb%' OR install_hmac LIKE 'cccccccc%' OR install_hmac LIKE 'dddddddd%' OR ip_hmac LIKE '203.0.113%' OR ip_hmac LIKE '192.0.2%'"
q "offlead_reports: one row per park/install/day and per park/IP/day (the 409s left no duplicates)" \
  "SELECT count(*) AS reports, count(DISTINCT park_id || install_hmac || day) AS distinct_installs, count(DISTINCT park_id || ip_hmac || day) AS distinct_ips FROM offlead_reports"
q "park_scores: the running totals for Clapham Common (3 reports: yes, no, unsure)" \
  "SELECT park_id, yes, no, unsure, datetime(updated_at / 1000, 'unixepoch') AS updated_at FROM park_scores WHERE park_id = 'osm:r1290065'"
q "park-scores query plan: the bbox query uses an index on parks (no scan of the table)" \
  "EXPLAIN QUERY PLAN SELECT p.park_id, s.yes, s.no, s.unsure FROM parks p JOIN park_scores s ON s.park_id = p.park_id WHERE p.lat BETWEEN 51.4 AND 51.5 AND p.lng BETWEEN -0.2 AND -0.1 ORDER BY s.yes + s.no + s.unsure DESC, p.park_id LIMIT 500"
q "events_daily: counts, value sums and occupied install buckets" \
  "SELECT day, event, dim, count, value_sum, installs_buckets FROM events_daily ORDER BY event, dim"
q "events_seen: buckets, never install hashes" \
  "SELECT day, event, dim, bucket FROM events_seen WHERE event = 'app_open' AND dim = '' ORDER BY bucket LIMIT 5"
q "limit_counters: the global ORS budget (key ors:<day>)" \
  "SELECT key, count, expires_at FROM limit_counters WHERE key LIKE 'ors:%'"
q "limit_counters: the per-IP ORS share (key ors-ip:<day>:<HMAC of the IP>)" \
  "SELECT key, count FROM limit_counters WHERE key LIKE 'ors-ip:%' ORDER BY count DESC LIMIT 4"
q "limit_counters: per-subject counters hold HMACs, never an address or install hash" \
  "SELECT key, count FROM limit_counters WHERE key NOT LIKE 'ors%' ORDER BY key LIMIT 8"
q "limit_counters: rows whose key contains a raw IP or install hash (must be 0)" \
  "SELECT count(*) AS leaks FROM limit_counters WHERE key LIKE '%203.0.113%' OR key LIKE '%198.51.100%' OR key LIKE '%192.0.2%' OR key LIKE '%aaaaaaaa%' OR key LIKE '%bbbbbbbb%'"
