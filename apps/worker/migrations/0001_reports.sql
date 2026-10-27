-- Off-lead reports and their running totals (SPEC section 11, F6).
--
-- A report is one answer ("yes" | "no" | "unsure") to "was it off-lead?" for one
-- park, from one install, on one UTC day. install_hash is the client's
-- weekly-salted SHA-256 of its install id: it cannot be traced back to a
-- device, and it changes every week.

CREATE TABLE offlead_reports (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  park_id      TEXT    NOT NULL,
  answer       TEXT    NOT NULL CHECK (answer IN ('yes', 'no', 'unsure')),
  created_at   INTEGER NOT NULL, -- unix milliseconds
  install_hash TEXT    NOT NULL,
  day          TEXT    NOT NULL  -- UTC date, YYYY-MM-DD
);

-- One report per park per install per day. A second attempt violates this and
-- the Worker answers 409.
CREATE UNIQUE INDEX offlead_reports_one_per_day
  ON offlead_reports (park_id, install_hash, day);

-- Running totals per park, updated in the same transaction as the report.
-- The client only uses them once yes + no + unsure >= 3 (F6); the Worker
-- returns counts and decides nothing.
-- lat/lng are the park's centroid (public data, rounded to ~100 m), sent by the
-- client with the report. They exist so GET /park-scores?bbox= can filter;
-- they are never the walker's position. Null until a report carries them.
CREATE TABLE park_scores (
  park_id    TEXT    PRIMARY KEY,
  "yes"      INTEGER NOT NULL DEFAULT 0,
  "no"       INTEGER NOT NULL DEFAULT 0,
  unsure     INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL, -- unix milliseconds
  lat        REAL,
  lng        REAL
);

CREATE INDEX park_scores_position ON park_scores (lat, lng);
