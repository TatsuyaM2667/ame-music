import { body, fail, json } from "../../server/lib.js";

const text = (v) => typeof v === "string" && v.trim() !== "" && v.length <= 300;
const isCover = (v) => v === null || (typeof v === "string" && v.length <= 500 && /^https:\/\/[a-z0-9-]+\.mzstatic\.com\/[^\s"'()]+$/.test(v));

/** Remembers the names of an Apple Music song that a member likes, saves or plays. The sound stays with Apple. */
export async function onRequestPost({ request, env }) {
  const { apple, title, artist, album, duration, art } = await body(request);
  const valid = typeof apple === "string" && /^\d{1,20}$/.test(apple) && text(title) && text(artist) && (album === "" || text(album))
    && Number.isFinite(duration) && duration >= 0 && isCover(art);
  if (!valid) return fail(400, "この曲は保存できません");
  const song = { key: `apple:${apple}`, apple, title, artist, album, duration, art, added: Date.now() };
  await env.DB.prepare("INSERT INTO songs (key, data) VALUES (?, ?) ON CONFLICT DO NOTHING").bind(song.key, JSON.stringify(song)).run();
  return json({});
}
