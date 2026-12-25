import { body, fail, isKey, json } from "../../server/lib.js";
import { toSong } from "./songs.js";

const isList = (v, max, ok) => Array.isArray(v) && v.length <= max && v.every(ok);
const isTime = (v) => Number.isInteger(v) && v >= 0 && v <= Date.now() + 864e5;
const isPlay = (v) => isList(v, 2, () => true) && isKey(v[0]) && (v[1] === null || isTime(v[1]));
const isArtist = (v) => isList(v, 2, () => true) && typeof v[0] === "string" && v[0] !== "" && v[0].length <= 300 && Number.isFinite(v[1]) && v[1] > 0;

/**
 * Takes a part of what a member brings over: songs that are not in the library, and favourites in the order of the other
 * service, newest first. The last part has the profile as well. Lists travel as one parameter: a request may run only a few queries.
 */
export async function onRequestPut({ request, env, data: { user } }) {
  const { source, songs = [], likes = [], at, skip = 0, profile } = await body(request);
  const kept = Array.isArray(songs) ? songs.map(toSong) : [null];
  if (!["apple", "spotify"].includes(source) || !isTime(at) || !Number.isInteger(skip) || skip < 0 || !isList(kept, 200, Boolean) || !isList(likes, 200, isKey)) return fail(400, "取り込む内容が正しくありません");
  if (profile && !(isList(profile.recent, 1000, isPlay) && isList(profile.artists, 300, isArtist) && isList(profile.seen, 5000, isKey))) return fail(400, "取り込む内容が正しくありません");
  const { recent, artists, seen } = profile ?? {};
  await env.DB.batch([
    env.DB.prepare("INSERT INTO songs (key, data) SELECT value ->> '$.key', value FROM json_each(?) WHERE true ON CONFLICT DO NOTHING").bind(JSON.stringify(kept)),
    env.DB.prepare("INSERT INTO likes (user_id, kind, id, at) SELECT ?, 'track', value, ? - key FROM json_each(?) WHERE true ON CONFLICT DO NOTHING").bind(user.id, at - skip, JSON.stringify(likes)),
    ...(profile ? [env.DB.prepare("INSERT INTO outside (user_id, source, at, data) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET at = excluded.at, data = excluded.data")
      .bind(user.id, source, at, JSON.stringify({ recent, artists, seen }))] : []),
  ]);
  return json({});
}

/** Forgets the history and taste that were brought over. Favourites stay: they are AME's own by now. */
export async function onRequestDelete({ env, data: { user } }) {
  await env.DB.prepare("DELETE FROM outside WHERE user_id = ?").bind(user.id).run();
  return json({});
}
