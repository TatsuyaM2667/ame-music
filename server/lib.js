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
