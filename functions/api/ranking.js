import { json } from "../../server/lib.js";

// Play counts per track and per member. The browser groups tracks into artists and albums.
export async function onRequestGet({ request, env, data: { user } }) {
  const q = new URL(request.url).searchParams;
  const days = Number(q.get("days"));
  const since = days > 0 ? Date.now() - days * 864e5 : 0;
  const all = q.get("who") === "all";
  const where = `FROM plays p JOIN users u ON u.id = p.user_id WHERE p.at >= ? AND ${all ? "u.share = 1" : "p.user_id = ?"}`;
  const args = all ? [since] : [since, user.id];
  const [tracks, listeners] = await env.DB.batch([
    env.DB.prepare(`SELECT p.key, COUNT(*) AS n ${where} GROUP BY p.key ORDER BY n DESC, MAX(p.at) DESC`).bind(...args),
    env.DB.prepare(`SELECT u.name, COUNT(*) AS n ${where} GROUP BY u.id ORDER BY n DESC LIMIT 100`).bind(...args),
  ]);
  return json({ tracks: tracks.results, listeners: listeners.results });
}
