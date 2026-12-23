-- GitHub's numeric id: unlike the login name it never changes hands. Accounts made through GitHub have an empty
-- password hash, which no password matches.
ALTER TABLE users ADD COLUMN github_id INTEGER;
CREATE UNIQUE INDEX users_github ON users (github_id);
