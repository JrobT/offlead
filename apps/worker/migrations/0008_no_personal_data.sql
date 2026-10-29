-- Decision 67: the Worker processes no personal data. No install hash and no
-- IP address is used any more, so nothing derived from either may stay:
--
-- 1. `report_guards` (migration 0005) held HMACs of each reporter's install
--    hash and IP address for the day, for the duplicate-report guard. The app
--    now stops a second report on the same park in a day, and the Worker caps
--    each park's reports a day from everyone (security audit L-11, a counter
--    in `limit_counters`). Dropped with its rows.
-- 2. `events_seen` (migration 0002) held the install-hash bucket (12 bits of
--    the hash) of each event, to estimate distinct installs, and
--    `events_daily.installs_buckets` held that estimate. Events are now plain
--    daily tallies (count and sum per day, event and bucket). Both dropped.
-- 3. `limit_counters` rows keyed by a person: the per-address shares
--    (`<scope>-share:<day>:<HMAC of the IP>`), the per-install limits
--    (`<scope>-install:<window>:<HMAC of the install hash>`), the ORS
--    per-address share (`ors-ip:<day>:<HMAC of the IP>`) and the loops
--    request ids (`loops-req:<HMAC of IP, install hash and id>`). Deleted.
--    The global daily counters (`<scope>:<day>`, one colon) stay, so the
--    day's caps carry on.
--
-- `offlead_reports` already holds only park, answer and day (0005), and
-- `park_scores` only each park's totals. After this migration no table holds
-- an install hash, an IP address, or anything computed from either. Deleted
-- rows stay in D1 Time Travel (restorable only by the account owner) for 7
-- days on the Free plan, then are gone.
--
-- NEEDS THE FOUNDER'S APPROVAL before it is applied anywhere but a local D1.
-- Apply it with the Worker that no longer writes these tables (the old one
-- writes `report_guards` and `events_seen` on every report and event).

DROP TABLE IF EXISTS report_guards;

DROP TABLE IF EXISTS events_seen;
ALTER TABLE events_daily DROP COLUMN installs_buckets;

-- Every old key with a subject has a second colon or is a request id; a global
-- daily counter is `<scope>:<day id>`. The new Worker's per-park report caps
-- (`reports-park:<day>:<park id>`, deployed just before this runs) hold no
-- identifier, and deleting them would reset every park's cap for the day.
DELETE FROM limit_counters
WHERE (key LIKE '%:%:%' OR key LIKE '%-req:%') AND key NOT LIKE 'reports-park:%';
