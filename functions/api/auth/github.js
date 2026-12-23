import { blocked, body, cookie, createSession, fail, hasGithub, isInvite, json, keyOf, randomHex, readCookie, recordFail } from "../../../server/lib.js";

const STATE = "__Host-github";

// The browser asks for GitHub's address here. The state cookie ties the answer to this browser and carries the
// invite code over; the code is checked again on return because cookies can be forged.
export async function onRequestPost({ request, env }) {
  if (!hasGithub(env)) return fail(503, "GitHubログインはまだ設定されていません");
  if (await blocked(request, env)) return fail(429, "失敗が続いたため、15分ほど待ってからやり直してください");
  const { invite = "" } = await body(request);
  if (invite !== "" && !(await isInvite(env, invite))) {
    await recordFail(request, env);
    return fail(403, "招待コードが違います");
  }
  const state = randomHex(32);
  const url = new URL("https://github.com/login/oauth/authorize");
  // No scope: only the public profile is needed.
  url.search = new URLSearchParams({ client_id: env.GITHUB_CLIENT_ID, redirect_uri: request.url, state });
  return json({ url: url.href }, { headers: { "set-cookie": cookie(`${state}.${encodeURIComponent(invite)}`, 600, STATE) } });
}

/** The numeric id and login name of whoever approved, or null. */
async function githubUser(request, env, code) {
  const headers = { accept: "application/json", "user-agent": "cloudflare-worker" }; // GitHub rejects requests without one
  const res = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers,
    body: new URLSearchParams({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, code }),
  });
  const { access_token: token } = await res.json(); // GitHub answers 200 even when the code is bad
  if (!token) return null;
  const user = await fetch("https://api.github.com/user", { headers: { ...headers, authorization: `Bearer ${token}` } });
  const { id, login } = user.ok ? await user.json() : {};
  return Number.isSafeInteger(id) && typeof login === "string" ? { id, login } : null;
}

// GitHub sends the browser back here. Every outcome is a redirect; public/app.js explains `?github=`.
export async function onRequestGet({ request, env, data }) {
  const back = (result, session) => {
    const headers = new Headers({ location: result ? `/?github=${result}` : "/", "cache-control": "no-store" });
    headers.append("set-cookie", cookie("", 0, STATE));
    if (session) headers.append("set-cookie", session);
    return new Response(null, { status: 302, headers });
  };

  const query = new URL(request.url).searchParams;
  const [state, invite] = readCookie(request, STATE)?.split(".") ?? [];
  if (!state || query.get("state") !== state) return back("failed");
  if (query.get("error") === "access_denied") return back("denied");
  const github = await githubUser(request, env, query.get("code") ?? "").catch(() => null);
  if (!github) return back("failed");

  const known = await env.DB.prepare("SELECT id FROM users WHERE github_id = ?").bind(github.id).first();
  if (data.user) { // signed in already: connect GitHub to this account
    if (known && known.id !== data.user.id) return back("taken");
    await env.DB.prepare("UPDATE users SET github_id = ? WHERE id = ?").bind(github.id, data.user.id).run();
    return back("linked");
  }
  if (known) return back("", await createSession(env, known.id));

  if (await blocked(request, env)) return back("failed");
  if (!invite) return back("invite");
  if (!(await isInvite(env, decodeURIComponent(invite)))) {
    await recordFail(request, env);
    return back("invite");
  }
  // The GitHub name may be too long or taken here, so fall back to a random ending.
  for (const name of [github.login.slice(0, 20), `${github.login.slice(0, 13)}-${randomHex(3)}`]) {
    if (name.length < 2) continue;
    const user = await env.DB.prepare(
      "INSERT INTO users (name, name_key, salt, hash, github_id, created) VALUES (?, ?, '', '', ?, ?) ON CONFLICT DO NOTHING RETURNING id",
    ).bind(name, keyOf(name), github.id, Date.now()).first();
    if (user) return back("", await createSession(env, user.id));
  }
  return back("failed");
}
