CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL UNIQUE, -- normalized name, so "Ame" and "ame" are one account
  salt TEXT NOT NULL,
  hash TEXT NOT NULL,
  share INTEGER NOT NULL DEFAULT 1, -- 1: history and plays are visible to other members
  created INTEGER NOT NULL
);
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);
CREATE TABLE fails (ip TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX fails_ip ON fails (ip, at);
CREATE TABLE plays (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX plays_user ON plays (user_id, at);
CREATE INDEX plays_at ON plays (at);
CREATE TABLE likes (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('track', 'album', 'artist')),
  id TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (user_id, kind, id)
);
CREATE TABLE playlists (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  tracks TEXT NOT NULL DEFAULT '[]', -- JSON array of track keys
  shared INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL
);
CREATE INDEX playlists_user ON playlists (user_id);
