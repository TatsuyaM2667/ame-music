import { body, fail, isArt, isKey, json } from "../../../server/lib.js";

const text = (v) => typeof v === "string" && v.trim() !== "" && v.length <= 300;
const between = (min, max) => (v) => Number.isInteger(v) && v >= min && v <= max;
export const FIELDS = {
  title: text, artist: text, album: text, art: isArt, no: between(1, 9999), year: between(1000, 9999),
  removed: (v) => v === true, // out of the library, but the file stays; deleting in songs.js takes the file too
};

/** Statements that lay the patches over what is stored for each song. One for the whole list: D1 limits how many a request may run. */
export const editStatements = (env, edits) => [
  env.DB.prepare(
    `INSERT OR REPLACE INTO track_edits (key, data)
     SELECT j.value ->> '$.key', json_patch(COALESCE(e.data, '{}'), j.value -> '$.patch')
     FROM json_each(?) j LEFT JOIN track_edits e ON e.key = j.value ->> '$.key'`,
  ).bind(JSON.stringify(edits)),
  env.DB.prepare("DELETE FROM track_edits WHERE data = '{}'"),
];

// { edits: [{ key, patch }], renamed?: { kind: "album" | "artist", from, to } }. null in a patch goes back to the value in library.json.
export async function onRequestPatch({ request, env }) {
  const { edits, renamed } = await body(request);
  const valid = Array.isArray(edits) && edits.length > 0 && edits.length <= 2000 && edits.every((e) => isKey(e?.key) && e.patch
    && Object.entries(e.patch).every(([k, v]) => Object.hasOwn(FIELDS, k) && (v === null || FIELDS[k](v))));
  if (!valid) return fail(400, "曲名、アーティスト、アルバムは空にできません。300文字以内で入力してください");
  if (renamed && !(["album", "artist"].includes(renamed.kind) && isKey(renamed.from) && isKey(renamed.to))) return fail(400, "新しい名前が正しくありません");
  const statements = editStatements(env, edits);
  if (renamed) { // likes and artist profiles are stored by name
    const { kind, from, to } = renamed;
    statements.push(
      env.DB.prepare("UPDATE OR IGNORE likes SET id = ?3 WHERE kind = ?1 AND id = ?2").bind(kind, from, to),
      env.DB.prepare("DELETE FROM likes WHERE kind = ? AND id = ?").bind(kind, from),
    );
    if (kind === "artist") {
      statements.push( // merging into an artist that has a profile keeps that one
        env.DB.prepare("UPDATE OR IGNORE artists SET name = ?2 WHERE name = ?1").bind(from, to),
        env.DB.prepare("DELETE FROM artists WHERE name = ?").bind(from),
      );
    }
  }
  await env.DB.batch(statements);
  return json({});
}
