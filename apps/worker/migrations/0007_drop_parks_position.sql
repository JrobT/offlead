-- Follow-up to 0006 (review of 2026-10-28, S5 and S6).
--
-- 1. Drop `parks_position`. Since 0006, GET /park-scores reads only
--    park_scores (its own position index), and `parks` is read only by its
--    primary key (POST /reports). The (lat, lng) index served nothing, but
--    every park inserted or replaced by the parks load wrote it: 3 rows a
--    park instead of 2, against D1's free 100k rows written a day.
--
-- 2. Backfill the position of every scored park that 0006 left without one,
--    because the park was not in `parks` when 0006 ran (production got 0006
--    before the parks load). Such a row is invisible to GET /park-scores:
--    BETWEEN never matches NULL. Only rows whose park is now loaded change;
--    the others stay NULL until the park is loaded and reported on again
--    (src/reports.ts fixes the position with each report). Run after the
--    parks load, this statement heals them all at once; it is safe to run
--    again (docs/runbook.md).
--
-- NEEDS THE FOUNDER'S APPROVAL before it is applied anywhere but a local D1.

DROP INDEX IF EXISTS parks_position;

UPDATE park_scores SET
  lat = (SELECT p.lat FROM parks p WHERE p.park_id = park_scores.park_id),
  lng = (SELECT p.lng FROM parks p WHERE p.park_id = park_scores.park_id)
WHERE (lat IS NULL OR lng IS NULL)
  AND EXISTS (SELECT 1 FROM parks p WHERE p.park_id = park_scores.park_id);
