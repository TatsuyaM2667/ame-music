import { body, fail, hasGithub, json } from "../../server/lib.js";

export async function onRequestGet({ env, data: { user } }) {
  const [likes, playlists, outside] = await env.DB.batch([
    env.DB.prepare("SELECT kind, id FROM likes WHERE user_id = ? ORDER BY at DESC").bind(user.id),
    env.DB.prepare(
      `SELECT p.id, p.name, p.tracks, p.shared, u.name AS owner, p.user_id = ?1 AS mine
       FROM playlists p JOIN users u ON u.id = p.user_id
       WHERE p.user_id = ?1 OR p.shared = 1 ORDER BY p.created DESC`,
    ).bind(user.id),
    env.DB.prepare("SELECT source, at, data FROM outside WHERE user_id = ?").bind(user.id),
  ]);
  return json({
    name: user.name,
    share: Boolean(user.share),
    admin: Boolean(user.admin),
    github: hasGithub(env) ? user.github_id !== null : null, // null: not offered on this site
    likes: likes.results,
    outside: Object.fromEntries(outside.results.map((r) => [r.source, { at: r.at, ...JSON.parse(r.data) }])), // see outside.js
    playlists: playlists.results.map((p) => ({ ...p, tracks: JSON.parse(p.tracks), shared: Boolean(p.shared), mine: Boolean(p.mine) })),
  });
}

export async function onRequestPatch({ request, env, data: { user } }) {
  const { share } = await body(request);
  if (typeof share !== "boolean") return fail(400, "設定の値が正しくありません");
  await env.DB.prepare("UPDATE users SET share = ? WHERE id = ?").bind(Number(share), user.id).run();
  return json({});
}
