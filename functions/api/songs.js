import { body, fail, json } from "../../server/lib.js";

const text = (v) => typeof v === "string" && v.trim() !== "" && v.length <= 300;
const isCover = (v) => v === null || (typeof v === "string" && v.length <= 500 && /^https:\/\/[a-z0-9-]+\.mzstatic\.com\/[^\s"'()]+$/.test(v));

/** A song of Apple's catalogue as it is stored, or null when something about it is wrong. */
export function toSong(input) {
  const { apple, title, artist, album, duration, art } = input ?? {};
  const valid = typeof apple === "string" && /^\d{1,20}$/.test(apple) && text(title) && text(artist) && (album === "" || text(album))
    && Number.isFinite(duration) && duration >= 0 && isCover(art);
  return valid ? { key: `apple:${apple}`, apple, title, artist, album, duration, art, added: Date.now() } : null;
}

/** Remembers the names of an Apple Music song that a member likes, saves or plays. The sound stays with Apple. */
export async function onRequestPost({ request, env }) {
  const song = toSong(await body(request));
  if (!song) return fail(400, "この曲は保存できません");
  await env.DB.prepare("INSERT INTO songs (key, data) VALUES (?, ?) ON CONFLICT DO NOTHING").bind(song.key, JSON.stringify(song)).run();
  return json({});
}
