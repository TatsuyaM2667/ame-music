-- Songs added on the admin page. The file is in R2 under the same key; library.json stays as it is.
CREATE TABLE songs (
  key TEXT PRIMARY KEY,
  data TEXT NOT NULL -- JSON with the fields a track has in library.json
);
