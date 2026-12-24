import { body, fail, json, randomHex } from "../../../server/lib.js";
import { FIELDS } from "./tracks.js";

const TYPES = { mp3: "audio/mpeg", m4a: "audio/mp4", flac: "audio/flac", ogg: "audio/ogg", opus: "audio/ogg", wav: "audio/wav" };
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

/** Deletes the file too. Only for songs added here, and only after they were taken out of the library. */
export async function onRequestDelete({ request, env }) {
  const key = new URL(request.url).searchParams.get("key") ?? "";
  const found = await env.DB.prepare(
    "SELECT 1 FROM songs s JOIN track_edits e ON e.key = s.key WHERE s.key = ? AND e.data ->> '$.removed' = 1",
  ).bind(key).first();
  if (!found) return fail(404, "完全に削除できる曲ではありません");
  await env.MUSIC.delete([key, lyricsOf(key)]);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM songs WHERE key = ?").bind(key),
    env.DB.prepare("DELETE FROM track_edits WHERE key = ?").bind(key),
    env.DB.prepare("DELETE FROM likes WHERE kind = 'track' AND id = ?").bind(key),
  ]);
  return json({});
}
