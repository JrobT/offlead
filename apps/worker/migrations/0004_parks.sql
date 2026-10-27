-- The parks a report can be about, loaded from the dog-data pipeline
-- (pipeline/parks-export.ts turns the green-spaces build into INSERT
-- statements). Clients never send a park's position: /reports accepts only a
-- park_id that exists here (404 otherwise), and /park-scores?bbox= filters by
-- the position stored here.
--
-- park_id is the pipeline's id: `osm:<n|w|r><id>` or `os:<OS Greenspace id>`.
-- lat/lng is a point inside the park (the pipeline computes it), WGS 84.

CREATE TABLE parks (
  park_id TEXT PRIMARY KEY,
  lat     REAL NOT NULL,
  lng     REAL NOT NULL,
  name    TEXT
);

-- The bbox query (lat range, then lng) uses this index.
CREATE INDEX parks_position ON parks (lat, lng);
