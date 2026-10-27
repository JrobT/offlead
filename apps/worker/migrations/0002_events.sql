-- Anonymous first-party counters (SPEC F15).
--
-- events_daily holds one row per UTC day, event name and dimension: how many
-- times it happened, the sum of its numeric value (divide by count for a mean,
-- e.g. latency), and an approximate number of distinct installs.
--
-- Distinct installs, the simple honest way: LINEAR COUNTING. Each install hash
-- falls into one of 4,096 buckets (its first 12 bits). events_seen records
-- which buckets were hit for a (day, event, dim); events_daily.installs_buckets
-- is how many are occupied. The estimate is
--
--     installs ~= -4096 * ln(1 - installs_buckets / 4096)
--
-- (about +/-2% up to 1,000 installs, and it counts, never lists, installs:
-- nothing in this table can be traced to one install). Without the correction
-- installs_buckets under-counts by 11% at 1,000 installs. The SPEC column
-- "installs_hll" is installs_buckets here: no HyperLogLog, because linear
-- counting needs no read-modify-write of a binary sketch and is exact enough
-- for the first thousand users. Past ~5,000 daily installs per event, move to
-- a bigger bitmap or HLL.

CREATE TABLE events_daily (
  day              TEXT    NOT NULL, -- UTC date, YYYY-MM-DD
  event            TEXT    NOT NULL,
  dim              TEXT    NOT NULL DEFAULT '', -- '' = no dimension
  count            INTEGER NOT NULL DEFAULT 0,
  value_sum        REAL    NOT NULL DEFAULT 0,
  installs_buckets INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, event, dim)
);

CREATE TABLE events_seen (
  day    TEXT    NOT NULL,
  event  TEXT    NOT NULL,
  dim    TEXT    NOT NULL DEFAULT '',
  bucket INTEGER NOT NULL CHECK (bucket BETWEEN 0 AND 4095),
  PRIMARY KEY (day, event, dim, bucket)
) WITHOUT ROWID;
