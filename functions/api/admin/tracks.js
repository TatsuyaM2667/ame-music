import { body, fail, isArt, isKey, json } from "../../../server/lib.js";

const text = (v) => typeof v === "string" && v.trim() !== "" && v.length <= 300;
const between = (min, max) => (v) => Number.isInteger(v) && v >= min && v <= max;
const FIELDS = { title: text, artist: text, album: text, art: isArt, no: between(1, 9999), year: between(1000, 9999) };

// { edits: [{ key, patch }], renamed?: { from, to } }. null in a patch goes back to the value in library.json.
export async function onRequestPatch({ request, env }) {
  const { edits, renamed } = await body(request);
  const valid = Array.isArray(edits) && edits.length > 0 && edits.length <= 2000 && edits.every((e) => isKey(e?.key) && e.patch
    && Object.entries(e.patch).every(([k, v]) => Object.hasOwn(FIELDS, k) && (v === null || FIELDS[k](v))));
  if (!valid) return fail(400, "曲名、アーティスト、アルバムは空にできません。300文字以内で入力してください");
  if (renamed && !(isKey(renamed.from) && isKey(renamed.to))) return fail(400, "アルバム名が正しくありません");
  // One statement for the whole list: D1 limits how many a request may run.
  const statements = [
    env.DB.prepare(
      `INSERT OR REPLACE INTO track_edits (key, data)
       SELECT j.value ->> '$.key', json_patch(COALESCE(e.data, '{}'), j.value -> '$.patch')
       FROM json_each(?) j LEFT JOIN track_edits e ON e.key = j.value ->> '$.key'`,
    ).bind(JSON.stringify(edits)),
    env.DB.prepare("DELETE FROM track_edits WHERE data = '{}'"),
  ];
  if (renamed) { // liked albums are stored by name
    statements.push(
      env.DB.prepare("UPDATE OR IGNORE likes SET id = ?2 WHERE kind = 'album' AND id = ?1").bind(renamed.from, renamed.to),
      env.DB.prepare("DELETE FROM likes WHERE kind = 'album' AND id = ?").bind(renamed.from),
    );
  }
  await env.DB.batch(statements);
  return json({});
}
