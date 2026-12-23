import { body, fail, isKey, json } from "../../server/lib.js";

export async function onRequestPost({ request, env, data: { user } }) {
  const { kind, id, on } = await body(request);
  if (!["track", "album", "artist"].includes(kind) || !isKey(id)) return fail(400, "対象が正しくありません");
  await (on
    ? env.DB.prepare("INSERT INTO likes (user_id, kind, id, at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING").bind(user.id, kind, id, Date.now())
    : env.DB.prepare("DELETE FROM likes WHERE user_id = ? AND kind = ? AND id = ?").bind(user.id, kind, id)
  ).run();
  return json({});
}
