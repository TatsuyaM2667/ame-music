import { json } from "../../server/lib.js";

// What administrators changed; the browser lays it over library.json, see public/catalog.js.
export async function onRequestGet({ env }) {
  const [tracks, artists] = await env.DB.batch([
    env.DB.prepare("SELECT key, data FROM track_edits"),
    env.DB.prepare("SELECT name, edit FROM artists"),
  ]);
  return json({
    tracks: Object.fromEntries(tracks.results.map((r) => [r.key, JSON.parse(r.data)])),
    artists: Object.fromEntries(artists.results.map((r) => [r.name, JSON.parse(r.edit)])),
  });
}
