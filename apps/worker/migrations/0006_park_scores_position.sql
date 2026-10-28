-- The park-scores query, driven from park_scores (spend audit, "The D1 read
-- budget"). It used to range-scan parks by latitude and join park_scores, so
-- it read every park in the box's latitude band across the country (11k rows
-- for a loop-sized box against 20k synthetic parks; about 20k with London
-- loaded) to return the few hundred that have reports.
--
-- Each scored park now carries its position (copied from `parks` when its
-- first report arrives; src/reports.ts), and GET /park-scores range-scans this
-- index: it reads only parks that have reports, in the box's latitude band.
--
-- NEEDS THE FOUNDER'S APPROVAL before it is applied anywhere but a local D1.

ALTER TABLE park_scores ADD COLUMN lat REAL;
ALTER TABLE park_scores ADD COLUMN lng REAL;

UPDATE park_scores SET
  lat = (SELECT p.lat FROM parks p WHERE p.park_id = park_scores.park_id),
  lng = (SELECT p.lng FROM parks p WHERE p.park_id = park_scores.park_id);

CREATE INDEX park_scores_position ON park_scores (lat, lng);
