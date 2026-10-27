-- Off-lead reports and their running totals (SPEC section 11, F6).
--
-- A report is one answer ("yes" | "no" | "unsure") to "was it off-lead?" for one
-- park, from one install, on one UTC day. The client's weekly-salted install
-- hash is never stored: the Worker keeps HMAC(REPORTS_SECRET, install hash +
-- day) instead, so reports cannot be joined across days even by someone who
-- has the table, and the same goes for the sender's IP address. Timestamps are
-- rounded to the day. Reports are deleted after REPORTS_RETENTION_DAYS (90) by
-- the daily cron (src/retention.ts); the totals in park_scores stay.

CREATE TABLE offlead_reports (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  park_id      TEXT    NOT NULL, -- a park in `parks` (migration 0004)
  answer       TEXT    NOT NULL CHECK (answer IN ('yes', 'no', 'unsure')),
  created_at   INTEGER NOT NULL, -- unix milliseconds of 00:00 UTC on the day of the report
  install_hmac TEXT    NOT NULL, -- HMAC-SHA-256(REPORTS_SECRET, installHash + ':' + day), hex
  ip_hmac      TEXT    NOT NULL, -- the same for the IP address, cut to 32 hex characters
  day          TEXT    NOT NULL  -- UTC date, YYYY-MM-DD
);

-- One report per park per install per day, and per park per IP address per
-- day (ballot stuffing with fresh install hashes from one address). A second
-- attempt violates one of these and the Worker answers 409.
CREATE UNIQUE INDEX offlead_reports_one_per_install_per_day
  ON offlead_reports (park_id, install_hmac, day);
CREATE UNIQUE INDEX offlead_reports_one_per_ip_per_day
  ON offlead_reports (park_id, ip_hmac, day);
CREATE INDEX offlead_reports_created ON offlead_reports (created_at);

-- Running totals per park, updated in the same transaction as the report.
-- The client only uses them once yes + no + unsure >= 3 (F6); the Worker
-- returns counts and decides nothing. A park's position is in `parks`.
CREATE TABLE park_scores (
  park_id    TEXT    PRIMARY KEY,
  "yes"      INTEGER NOT NULL DEFAULT 0,
  "no"       INTEGER NOT NULL DEFAULT 0,
  unsure     INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL -- unix milliseconds of 00:00 UTC on the day of the last report
);
