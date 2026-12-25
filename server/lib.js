const SESSION_DAYS = 180;
const COOKIE = "__Host-session";

export const json = (data, init) => Response.json(data, { ...init, headers: { "cache-control": "no-store", ...init?.headers } });
export const fail = (status, error) => json({ error }, { status });

const hex = (bytes) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
export const randomHex = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
export const sha256 = async (text) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));

// The browser sends PBKDF2(password), see public/store.js: stretching here would exceed the Workers CPU limit.
export const hashOf = (salt, secret) => sha256(`${salt}:${secret}`);

/** Request body as an object; {} when it is missing or not a JSON object, so validation rejects it. */
export async function body(request) {
  const data = await request.json().catch(() => null);
  return data && typeof data === "object" ? data : {};
}

export const isKey = (key) => typeof key === "string" && key.length > 0 && key.length <= 1024;

/** Every file in the bucket, with its key and size. */
export async function listFiles(env) {
  const files = [];
  let cursor;
  do {
    const page = await env.MUSIC.list({ cursor });
    files.push(...page.objects);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return files;
}

/** Sends an object from R2, whole or the range that was asked for. */
export async function sendFile(request, env, key) {
  // Passing the request headers lets R2 answer Range requests, which <audio> needs for seeking.
  const obj = await env.MUSIC.get(key, { range: request.headers });
  if (!obj) return new Response("not found", { status: 404 });

  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  // Some videos were uploaded without a type, and Safari refuses to play those.
  if (!headers.has("content-type") && key.endsWith(".mp4")) headers.set("content-type", "video/mp4");
  headers.set("etag", obj.httpEtag);
  headers.set("accept-ranges", "bytes");
  headers.set("cache-control", "private, max-age=86400");

  // R2 may return range fields set to undefined, so check values rather than key presence.
  const r = obj.range ?? {};
  if (!request.headers.has("range") || (r.offset === undefined && r.length === undefined && r.suffix === undefined)) {
    headers.set("content-length", String(obj.size));
    return new Response(obj.body, { headers });
  }
  const length = r.suffix !== undefined ? Math.min(r.suffix, obj.size) : (r.length ?? obj.size - (r.offset ?? 0));
  const offset = r.suffix !== undefined ? obj.size - length : (r.offset ?? 0);
  headers.set("content-range", `bytes ${offset}-${offset + length - 1}/${obj.size}`);
  headers.set("content-length", String(length));
  return new Response(obj.body, { status: 206, headers });
}

/** What administrators changed. public/catalog.js lays it over library.json. */
export async function readEdits(env) {
  const [tracks, artists, songs] = await env.DB.batch([
    env.DB.prepare("SELECT key, data FROM track_edits"),
    env.DB.prepare("SELECT name, edit FROM artists"),
    env.DB.prepare("SELECT data FROM songs"),
  ]);
  return {
    tracks: Object.fromEntries(tracks.results.map((r) => [r.key, JSON.parse(r.data)])),
    artists: Object.fromEntries(artists.results.map((r) => [r.name, JSON.parse(r.edit)])),
    songs: songs.results.map((r) => JSON.parse(r.data)),
  };
}

/** Id of a picture: a file in public/art ("artist-..." for photos), or "u/..." for one added on the admin page. */
export const isArt = (v) => typeof v === "string" && /^(u\/|artist-)?[0-9a-f]{16}$/.test(v);

export async function createSession(env, userId) {
  const token = randomHex(32);
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE expires < ?").bind(now),
    env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires) VALUES (?, ?, ?)")
      .bind(await sha256(token), userId, now + SESSION_DAYS * 864e5),
  ]);
  return cookie(token, SESSION_DAYS * 86400);
}

export const cookie = (value, maxAge, name = COOKIE) => `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

export const readCookie = (request, name) => request.headers.get("cookie")?.match(new RegExp(`(?:^|; )${name}=([^;]+)`))?.[1];
export const sessionToken = (request) => readCookie(request, COOKIE);

export const keyOf = (name) => name.normalize("NFKC").toLowerCase();

export const hasGithub = (env) => Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET);

/** Fails closed: without a configured code nobody can join. */
export async function isInvite(env, invite) {
  return Boolean(env.INVITE_CODE) && typeof invite === "string" && (await sha256(invite.trim())) === (await sha256(env.INVITE_CODE));
}

// Wrong passwords and invite codes are counted per address.
const WINDOW = 15 * 60e3;
const MAX_FAILS = 20;
const ipOf = (request) => request.headers.get("cf-connecting-ip") ?? "";

export async function blocked(request, env) {
  const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM fails WHERE ip = ? AND at > ?").bind(ipOf(request), Date.now() - WINDOW).first();
  return n >= MAX_FAILS;
}

export async function recordFail(request, env) {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM fails WHERE at < ?").bind(Date.now() - WINDOW),
    env.DB.prepare("INSERT INTO fails (ip, at) VALUES (?, ?)").bind(ipOf(request), Date.now()),
  ]);
}

export async function sessionUser(request, env) {
  const token = sessionToken(request);
  if (!token) return null;
  return env.DB.prepare(
    "SELECT u.id, u.name, u.share, u.github_id, u.admin FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires > ?",
  ).bind(await sha256(token), Date.now()).first();
}
