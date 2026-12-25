-- What a member listens to in Apple Music and Spotify, brought over by public/import.js. Only that member sees it.
CREATE TABLE outside (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('apple', 'spotify')),
  at INTEGER NOT NULL,
  data TEXT NOT NULL, -- JSON: recent [[key, at or null]], artists [[name, n]], seen [keys of the favourites brought over]
  PRIMARY KEY (user_id, source)
);
