import { body, fail, isKey, json, randomHex } from "../../../server/lib.js";
import { FIELDS } from "./tracks.js";

export const TYPES = { mp3: "audio/mpeg", m4a: "audio/mp4", flac: "audio/flac", ogg: "audio/ogg", opus: "audio/ogg", wav: "audio/wav" };
const KEY = /^ame-music\/songs\/[0-9a-f]{32}\.[a-z0-9]+$/;
const lyricsOf = (key) => key.replace(/\w+$/, "lrc");

/** Stores the file under a new name, so it can never replace another one. The song appears once POST describes it. */
export async function onRequestPut({ request, env }) {
  const type = new URL(request.url).searchParams.get("type");
  if (!Object.hasOwn(TYPES, type) || !request.body) return fail(400, "この形式の曲は追加できません");
  const key = `ame-music/songs/${randomHex(16)}.${type}`;
  await env.MUSIC.put(key, request.body, { httpMetadata: { contentType: TYPES[type] } });
  return json({ key });
}

export async function onRequestPost({ request, env }) {
  const { key, lrc, duration, ...info } = await body(request);
  const valid = KEY.test(key) && Number.isFinite(duration) && duration > 0
    && ["title", "artist", "album"].every((f) => info[f]) && Object.entries(info).every(([k, v]) => k !== "removed" && Object.hasOwn(FIELDS, k) && FIELDS[k](v))
    && (lrc === undefined || (typeof lrc === "string" && lrc.length <= 200_000));
  if (!valid) return fail(400, "曲名、アーティスト、アルバムは空にできません。300文字以内で入力してください");
  if (!(await env.MUSIC.head(key))) return fail(404, "曲のファイルが届いていません。もう一度追加してください");
  if (lrc) await env.MUSIC.put(lyricsOf(key), lrc, { httpMetadata: { contentType: "text/plain; charset=utf-8" } });
  const song = { ...info, key, duration, art: info.art ?? null, added: Date.now(), lrc: lrc ? lyricsOf(key) : null };
  await env.DB.prepare("INSERT INTO songs (key, data) VALUES (?, ?) ON CONFLICT DO NOTHING").bind(key, JSON.stringify(song)).run();
  return json({});
}

/** Deletes songs for good, with their sound, lyrics, video and a cover that nothing else uses. */
export async function onRequestDelete({ request, env }) {
  const { keys } = await body(request);
  if (!Array.isArray(keys) || keys.length > 2000 || !keys.every(isKey)) return fail(400, "削除する曲が正しくありません");
  const list = JSON.stringify(keys);
  const within = "IN (SELECT value FROM json_each(?))";
  const [added, covers, lyrics] = await env.DB.batch([
    env.DB.prepare(`SELECT data FROM songs WHERE key ${within} AND data ->> '$.apple' IS NULL`).bind(list),
    env.DB.prepare(`SELECT data ->> '$.art' AS id FROM songs WHERE key ${within} UNION SELECT data ->> '$.art' FROM track_edits WHERE key ${within}`).bind(list, list),
    env.DB.prepare(`SELECT data ->> '$.lrc' AS key FROM track_edits WHERE key ${within} AND data ->> '$.lrc' IS NOT NULL`).bind(list),
  ]);
  const library = await env.MUSIC.get(env.LIBRARY_KEY ?? "library.json");
  if (!library) return fail(404, "曲の一覧が見つかりません");
  const { tracks } = await library.json();
  const chosen = new Set(keys);
  const listed = tracks.filter((t) => chosen.has(t.key));
  const songs = [...listed, ...added.results.map((r) => JSON.parse(r.data))];
  if (!songs.length) return fail(404, "この曲はもう削除されています");

  const filesOf = (t) => [t.key, t.lrc, t.mv].filter(Boolean);
  const needed = new Set(tracks.filter((t) => !chosen.has(t.key)).flatMap(filesOf));
  // The files go first: if anything fails after that, the song is still listed and can be deleted again.
  await deleteFiles(env, [...songs.flatMap(filesOf), ...lyrics.results.map((r) => r.key)].filter((f) => !needed.has(f)));
  const deleted = JSON.stringify(songs.map((t) => t.key));
  const results = await env.DB.batch([
    env.DB.prepare(`DELETE FROM songs WHERE key ${within}`).bind(deleted),
    env.DB.prepare(`DELETE FROM track_edits WHERE key ${within}`).bind(deleted),
    env.DB.prepare(`DELETE FROM likes WHERE kind = 'track' AND id ${within}`).bind(deleted),
    // library.json still names these, so remember that they are gone.
    env.DB.prepare(`INSERT OR REPLACE INTO track_edits (key, data) SELECT value, '{"gone":true}' FROM json_each(?)`).bind(JSON.stringify(listed.map((t) => t.key))),
    env.DB.prepare("SELECT data ->> '$.art' AS id FROM songs UNION SELECT data ->> '$.art' FROM track_edits UNION SELECT edit ->> '$.photo' FROM artists"),
  ]);
  const used = new Set(results.at(-1).results.map((r) => r.id));
  const unused = covers.results.map((r) => r.id).filter((id) => id?.startsWith("u/") && !used.has(id));
  await deleteFiles(env, unused.flatMap((id) => ["112", "400", "512"].map((size) => `ame-music/art/${id.slice(2)}-${size}.jpg`)));
  return json({});
}

async function deleteFiles(env, files) {
  for (let i = 0; i < files.length; i += 1000) await env.MUSIC.delete(files.slice(i, i + 1000)); // R2 takes 1000 at a time
}
