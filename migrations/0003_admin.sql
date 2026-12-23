ALTER TABLE users ADD COLUMN admin INTEGER NOT NULL DEFAULT 0;
-- Only what differs from library.json, so rebuilding that file keeps the edits and an edit can be undone.
CREATE TABLE track_edits (
  key TEXT PRIMARY KEY,
  data TEXT NOT NULL -- JSON with any of title, artist, album, art, no, year
);
CREATE TABLE artists (
  name TEXT PRIMARY KEY,
  edit TEXT NOT NULL -- JSON with any of bio, since, origin, genres, site, photo; the rest comes from public/wiki.js
);
