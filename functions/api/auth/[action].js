import { blocked, body, cookie, createSession, fail, hasGithub, isInvite, json, keyOf, randomHex, recordFail, sessionToken, sha256 } from "../../../server/lib.js";

// The browser sends PBKDF2(password), see public/api.js: stretching here would exceed the Workers CPU limit.
const hashOf = (salt, secret) => sha256(`${salt}:${secret}`);

/** Tells the login screen whether to offer GitHub. */
export function onRequestGet({ env, params }) {
  return params.action === "methods" ? json({ github: hasGithub(env) }) : fail(404, "not found");
}

export async function onRequestPost({ request, env, params }) {
  if (params.action === "logout") {
    const token = sessionToken(request);
    if (token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(token)).run();
    return json({}, { headers: { "set-cookie": cookie("", 0) } });
  }
  if (params.action !== "login" && params.action !== "signup") return fail(404, "not found");

  if (await blocked(request, env)) return fail(429, "失敗が続いたため、15分ほど待ってからやり直してください");
  const reject = async (status, message) => {
    await recordFail(request, env);
    return fail(status, message);
  };

  const { name, secret, invite } = await body(request);
  if (typeof name !== "string" || !/^[\p{L}\p{N}_-]{2,20}$/u.test(name)) {
    return fail(400, "名前は2〜20文字で、文字・数字・_・- が使えます");
  }
  if (typeof secret !== "string" || !/^[0-9a-f]{64}$/.test(secret)) return fail(400, "パスワードを確認してください");

  if (params.action === "signup") {
    if (!(await isInvite(env, invite))) return reject(403, "招待コードが違います");
    const salt = randomHex(16);
    const user = await env.DB.prepare(
      "INSERT INTO users (name, name_key, salt, hash, created) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING id",
    ).bind(name, keyOf(name), salt, await hashOf(salt, secret), Date.now()).first();
    if (!user) return fail(409, "その名前は使われています");
    return json({}, { headers: { "set-cookie": await createSession(env, user.id) } });
  }

  const user = await env.DB.prepare("SELECT id, salt, hash FROM users WHERE name_key = ?").bind(keyOf(name)).first();
  if ((await hashOf(user?.salt ?? "", secret)) !== user?.hash) return reject(401, "名前かパスワードが違います");
  return json({}, { headers: { "set-cookie": await createSession(env, user.id) } });
}
