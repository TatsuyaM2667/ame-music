-- For other music apps, see functions/rest/. Kept as it is: their login sends md5(key + salt), which only the key itself can check.
ALTER TABLE users ADD COLUMN api_key TEXT;
CREATE UNIQUE INDEX users_api_key ON users (api_key);
