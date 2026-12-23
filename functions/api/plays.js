import { body, fail, isKey, json } from "../../server/lib.js";

export async function onRequestPost({ request, env, data: { user } }) {
  const { key } = await body(request);
  if (!isKey(key)) return fail(400, "曲が正しくありません");
  await env.DB.prepare("INSERT INTO plays (user_id, key, at) VALUES (?, ?, ?)").bind(user.id, key, Date.now()).run();
  return json({});
}

// ?who=all lists members who share their history; anything else lists only your own.
export async function onRequestGet({ request, env, data: { user } }) {
  const q = new URL(request.url).searchParams;
  const before = Number(q.get("before")) || Date.now() + 1;
  const all = q.get("who") === "all";
  const { results } = await env.DB.prepare(
    `SELECT p.key, p.at, u.name FROM plays p JOIN users u ON u.id = p.user_id
     WHERE p.at < ? AND ${all ? "u.share = 1" : "p.user_id = ?"} ORDER BY p.at DESC LIMIT 100`,
  ).bind(...(all ? [before] : [before, user.id])).all();
  return json(results);
}
