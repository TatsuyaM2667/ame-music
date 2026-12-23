import { body, fail, isKey, json } from "../../../server/lib.js";

const cleanName = (name) => (typeof name === "string" ? name.trim().slice(0, 80) : "");
const validTracks = (t) => Array.isArray(t) && t.length <= 5000 && t.every(isKey);

export async function onRequestPost({ request, env, params, data: { user } }) {
  if (params.id) return fail(404, "not found");
  const { name, tracks = [] } = await body(request);
  if (!cleanName(name)) return fail(400, "プレイリスト名を入力してください");
  if (!validTracks(tracks)) return fail(400, "曲の一覧が正しくありません");
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO playlists (id, user_id, name, tracks, created) VALUES (?, ?, ?, ?, ?)")
    .bind(id, user.id, cleanName(name), JSON.stringify(tracks), Date.now()).run();
  return json({ id });
}

// shortcut: the whole track list is replaced, so two devices editing at once keep the last write
export async function onRequestPatch({ request, env, params, data: { user } }) {
  const { name, tracks, shared } = await body(request);
  if (name !== undefined && !cleanName(name)) return fail(400, "プレイリスト名を入力してください");
  if (tracks !== undefined && !validTracks(tracks)) return fail(400, "曲の一覧が正しくありません");
  const { meta } = await env.DB.prepare(
    `UPDATE playlists SET name = COALESCE(?, name), tracks = COALESCE(?, tracks), shared = COALESCE(?, shared)
     WHERE id = ? AND user_id = ?`,
  ).bind(
    name === undefined ? null : cleanName(name),
    tracks === undefined ? null : JSON.stringify(tracks),
    shared === undefined ? null : Number(Boolean(shared)),
    params.id?.[0] ?? "", user.id,
  ).run();
  return meta.changes ? json({}) : fail(404, "プレイリストが見つかりません");
}

export async function onRequestDelete({ env, params, data: { user } }) {
  const { meta } = await env.DB.prepare("DELETE FROM playlists WHERE id = ? AND user_id = ?").bind(params.id?.[0] ?? "", user.id).run();
  return meta.changes ? json({}) : fail(404, "プレイリストが見つかりません");
}
