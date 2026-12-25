import assert from "node:assert/strict";
import test from "node:test";
import { SERVICES, findLyrics, findSongs, serviceOf } from "../public/services.js";

// remote.js needs a page: just enough of one to load it.
globalThis.document = { getElementById: () => new EventTarget() };
globalThis.addEventListener = () => {};
globalThis.setInterval = () => {}; // its clock would keep the test running
globalThis.fetch = async () => new Response(Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0), { headers: { "content-type": "application/wasm" } }); // an empty module
const { accepts, choose, merge, withWeb } = await import("../public/remote.js");

const reply = (data, status = 200) => async (url) => (reply.url = url, new Response(JSON.stringify(data), { status }));

test("findSongs: songs from Apple with the key and address that belong to their id", async () => {
  const song = { trackId: 1528119630, trackName: "A & B", artistName: "C", trackTimeMillis: 61000, artworkUrl100: "https://x/a.jpg" };
  const songs = await findSongs("a&b", reply({ results: [song, { ...song, trackId: undefined }] }));
  assert.equal(songs.length, 1);
  assert.equal(new URL(reply.url).searchParams.get("term"), "a&b");
  assert.deepEqual([songs[0].duration, songs[0].apple, songs[0].key], [61, "1528119630", "apple:1528119630"]);
  assert.equal(SERVICES["Apple Music"](songs[0]), "https://music.apple.com/jp/song/1528119630");
  for (const open of Object.values(SERVICES)) assert.equal(new URL(open(songs[0])).protocol, "https:");
  assert.equal(new URL(SERVICES.YouTube(songs[0])).searchParams.get("search_query"), "A & B C");
  await assert.rejects(findSongs("x", reply({}, 403)));
});

test("accepts: only the song Apple Music was asked for, once, and only when it sounds", () => {
  const song = { apple: "1" };
  assert.equal(accepts(song, { track: "1", playing: true }), true);
  assert.equal(accepts(song, { track: "2", playing: true }), false);
  assert.equal(accepts(song, { track: "1", playing: false }), false);
  assert.equal(accepts({ ...song, as: "1" }, { track: "1", playing: true }), false); // already playing
  assert.equal(accepts({ key: "a.mp3" }, { track: "", playing: true }), false);
  assert.equal(accepts(song, null), false);
});

test("findLyrics: timed before plain, null when unknown", async () => {
  const song = { title: "t", artist: "a", duration: 100.4 };
  assert.equal(await findLyrics(song, reply({ syncedLyrics: "[00:01.00]x", plainLyrics: "x" })), "[00:01.00]x");
  assert.equal(new URL(reply.url).searchParams.get("duration"), "100");
  assert.equal(await findLyrics(song, reply({ syncedLyrics: null, plainLyrics: "x" })), "x");
  assert.equal(await findLyrics(song, reply({}, 404)), null);
  assert.equal(await findLyrics({ title: "a video", artist: "" }, () => assert.fail("asked without an artist")), null);
});

test("serviceOf", () => {
  assert.equal(serviceOf("https://music.youtube.com/watch?v=1"), "YouTube Music");
  assert.equal(serviceOf("https://open.spotify.com.example.com/"), null);
  assert.equal(serviceOf(""), null);
});

test("other apps: a report about the same song keeps its object, and the last one started is shown", () => {
  const report = (id, more) => ({ id, app: id, url: "", title: "t", artist: "a", album: "", art: "", duration: 10, position: 0, playing: false, ...more });
  const [a, b] = merge([], [report("a"), report("b"), report("no title", { title: "" })]);
  const next = merge([a, b], [report("a", { playing: true, position: 4 }), report("b", { title: "new" })]);
  assert.equal(next[0], a);
  assert.equal(a.playing, true);
  assert.ok(a.time >= 4);
  assert.notEqual(next[1], b);
  assert.equal(choose(b, [a, b], a, true), b);       // just started
  assert.equal(choose(undefined, next, b, true), next[1]); // still the same app
  assert.equal(choose(undefined, [a], null, true), null);  // AME has its own song
  assert.equal(choose(undefined, [b, a], null, false), a); // a playing one before a paused one
  assert.equal(choose(undefined, [], a, false), null);     // the app was closed
});

test("the web player's song is shown once, as the add-on reports it", () => {
  const zen = { id: "org.mpris.MediaPlayer2.firefox.1", title: "群青", url: "" };
  const video = { id: "org.mpris.MediaPlayer2.firefox.2", title: "MV", url: "https://www.youtube.com/watch?v=1" };
  assert.deepEqual(withWeb([zen, video], { title: "群青", track: "1" }).map((r) => r.id), [video.id, "web"]);
  assert.deepEqual(withWeb([zen], null), [zen]);
  assert.deepEqual(withWeb([zen], { title: "" }), [zen]); // connected, nothing played yet
});
