#!/usr/bin/env bash
# What the local D1 holds after the curl transcript. Usage: ./d1-queries.sh > d1-after-calls.txt
cd "$(dirname "$0")/../../../apps/worker" || exit 1
q() {
  printf '\n--- %s\n$ wrangler d1 execute offlead --local --command "%s"\n' "$1" "$2"
  pnpm exec wrangler d1 execute offlead --local --command "$2" 2>&1 | grep -v -E 'wrangler [0-9]|^─|update available|Resource location|To execute on your|^$'
}
q "reports: one row per park per install per day" \
  "SELECT id, park_id, answer, substr(install_hash, 1, 8) AS install, day FROM offlead_reports WHERE park_id = 'park-clapham-common' ORDER BY id"
q "park_scores: the running totals; lat/lng is the park centroid, rounded to ~100 m" \
  "SELECT park_id, yes, no, unsure, lat, lng FROM park_scores WHERE park_id = 'park-clapham-common'"
q "park_scores: row count (the 20 limit-park-* rows come from the daily limit demo)" \
  "SELECT count(*) AS parks, sum(yes + no + unsure) AS reports FROM park_scores"
q "offlead_reports: 409 left no duplicate (one row per park/install/day)" \
  "SELECT count(*) AS reports, count(DISTINCT park_id || install_hash || day) AS distinct_keys FROM offlead_reports"
q "events_daily: counts, value sums and occupied install buckets" \
  "SELECT day, event, dim, count, value_sum, installs_buckets FROM events_daily ORDER BY event, dim"
q "events_seen: buckets, never install hashes" \
  "SELECT day, event, dim, bucket FROM events_seen WHERE event = 'app_open' AND dim = '' ORDER BY bucket LIMIT 5"
q "limit_counters: the ORS budget (key ors:<day>)" \
  "SELECT key, count, expires_at FROM limit_counters WHERE key LIKE 'ors:%'"
q "limit_counters: per-subject counters hold salted hashes, never an address or install hash" \
  "SELECT substr(key, 1, 40) AS key_start, count FROM limit_counters WHERE key NOT LIKE 'ors:%' ORDER BY key LIMIT 8"
q "limit_counters: rows whose key contains a raw IP or install hash (must be 0)" \
  "SELECT count(*) AS leaks FROM limit_counters WHERE key LIKE '%203.0.113%' OR key LIKE '%198.51.100%' OR key LIKE '%192.0.2%' OR key LIKE '%aaaaaaaa%' OR key LIKE '%bbbbbbbb%'"
