-- Persistent counters for the limits the Workers Rate Limiting binding cannot
-- do (it only has 10 s and 60 s windows): per-install and per-IP hourly and
-- daily limits (F14), and the global daily ORS budget.
--
-- key is "<scope>:<window id>[:<hash of the subject>]", e.g.
--   loops-install:493012:9f2c...   (30 per hour per install hash)
--   ors:20388                      (1,800 per UTC day, all callers)
-- Subjects (IP addresses, install hashes) are stored only as
-- HMAC(LIMITS_SECRET, scope + window + subject), cut to 32 hex characters: the
-- hash changes with every window and cannot be reversed without the secret.
-- Rows are deleted some time after their window ends (expires_at).

CREATE TABLE limit_counters (
  key        TEXT    PRIMARY KEY,
  count      INTEGER NOT NULL,
  expires_at INTEGER NOT NULL -- unix seconds
);

CREATE INDEX limit_counters_expires ON limit_counters (expires_at);
