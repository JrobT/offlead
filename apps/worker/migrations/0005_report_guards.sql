-- PRIV-02: stored reports become anonymous after their day.
--
-- Until now each row in offlead_reports kept HMAC(REPORTS_SECRET, install
-- hash + day) and the same for the IP address for its 90 days: pseudonymous,
-- because whoever holds the secret and an IP address can find which parks that
-- address reported on that day. The HMACs are only needed for the duplicate
-- guard (one report per park per install, and per IP, per UTC day), so they
-- move to report_guards, which the daily cron empties of every day before
-- today (src/retention.ts). offlead_reports keeps park, answer and day only.
--
-- NEEDS THE FOUNDER'S APPROVAL before it is applied anywhere but a local D1.

-- WITHOUT ROWID, keyed by day first: the guard is the primary key (no extra
-- index row per report), and the cron's "day < today" delete is a key range.
CREATE TABLE report_guards (
  day          TEXT NOT NULL, -- UTC date, YYYY-MM-DD
  park_id      TEXT NOT NULL,
  install_hmac TEXT NOT NULL, -- HMAC-SHA-256(REPORTS_SECRET, 'install:' + installHash + ':' + day), hex
  ip_hmac      TEXT NOT NULL, -- HMAC-SHA-256(REPORTS_SECRET, 'ip:' + IP or /64 + ':' + day), 32 hex
  PRIMARY KEY (day, park_id, install_hmac)
) WITHOUT ROWID;

-- One report per park per IP address per day (ballot stuffing with fresh
-- install hashes from one address). The primary key covers the install.
CREATE UNIQUE INDEX report_guards_one_per_ip ON report_guards (day, park_id, ip_hmac);

-- Today's guards carry over, so nobody can report twice on the day this runs.
-- Earlier days' HMACs are dropped with the columns below.
INSERT INTO report_guards (day, park_id, install_hmac, ip_hmac)
  SELECT day, park_id, install_hmac, ip_hmac FROM offlead_reports
  WHERE day >= strftime('%Y-%m-%d', 'now');

-- SQLite can drop a column only when no index uses it.
DROP INDEX offlead_reports_one_per_install_per_day;
DROP INDEX offlead_reports_one_per_ip_per_day;
ALTER TABLE offlead_reports DROP COLUMN install_hmac;
ALTER TABLE offlead_reports DROP COLUMN ip_hmac;
