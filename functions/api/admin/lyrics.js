import { body, fail, isKey, json, randomHex } from "../../../server/lib.js";
import { TYPES } from "./songs.js";
import { editStatements } from "./tracks.js";

const OWN = /^ame-music\/lyrics\/[0-9a-f]{32}\.lrc$/; // files that came with the library are left alone
const typeOf = (key) => (typeof key === "string" ? TYPES[key.split(".").pop().toLowerCase()] : undefined);

async function setLyrics(env, key, patch) {
  const before = await env.DB.prepare("SELECT data ->> '$.lrc' AS lrc FROM track_edits WHERE key = ?").bind(key).first();
  await env.DB.batch(editStatements(env, [{ key, patch }]));
  if (OWN.test(before?.lrc)) await env.MUSIC.delete([before.lrc]);
  return json({ lrc: patch.lrc });
}

/** Saves the lyrics of a song. Every version gets a new name, because browsers keep files for a day. */
export async function onRequestPut({ request, env }) {
  const { key, lrc, from } = await body(request);
  if (!isKey(key) || !typeOf(key) || typeof lrc !== "string" || !lrc.trim() || lrc.length > 200_000 || !["hand", "lrclib", "ai"].includes(from)) return fail(400, "歌詞が正しくありません");
  if (!(await env.MUSIC.head(key))) return fail(404, "曲のファイルが見つかりません");
  const name = `ame-music/lyrics/${randomHex(16)}.lrc`;
  await env.MUSIC.put(name, lrc, { httpMetadata: { contentType: "text/plain; charset=utf-8" } });
  return setLyrics(env, key, { lrc: name, lrcFrom: from });
}

/** Goes back to the lyrics that came with the song, or to none. */
export async function onRequestDelete({ request, env }) {
  const { key } = await body(request);
  return isKey(key) ? setLyrics(env, key, { lrc: null, lrcFrom: null }) : fail(400, "曲が正しくありません");
}

/** Listens to the song and writes down what is sung: [{ start, text, words: [[start, word]] }]. */
export async function onRequestPost({ request, env }) {
  const { key } = await body(request);
  if (!isKey(key) || !typeOf(key)) return fail(400, "曲が正しくありません");
  const file = await env.MUSIC.get(key);
  if (!file) return fail(404, "曲のファイルが見つかりません");
  try {
    // As a stream: turning a whole song into base64 would exceed the CPU limit.
    const { segments = [] } = await env.AI.run("@cf/openai/whisper-large-v3-turbo", {
      audio: { body: file.body, contentType: typeOf(key) }, condition_on_previous_text: false, // or one mistake repeats to the end
    });
    return json(segments.map(({ start, text, words = [] }) => ({ start, text: text.trim(), words: words.map((w) => [w.start, w.word]) })));
  } catch (err) {
    console.error(err);
    return fail(503, /neurons|allocation|4006/.test(err.message) ? "今日の無料枠を使い切りました。日本時間の朝9時に戻ります" : "曲を聞き取れませんでした。少し待ってからやり直してください");
  }
}
