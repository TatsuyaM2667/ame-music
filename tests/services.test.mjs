import assert from "node:assert/strict";
import test from "node:test";
import { SERVICES, findLyrics, findSongs, matchSpotify, serviceOf } from "../public/services.js";

// remote.js needs a page: just enough of one to load it.
globalThis.document = { getElementById: () => new EventTarget() };
globalThis.addEventListener = () => {};
globalThis.setInterval = () => {}; // its clock would keep the test running
globalThis.fetch = async () => new Response(Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0), { headers: { "content-type": "application/wasm" } }); // an empty module
const { accepts, choose, merge, withWeb } = await import("../public/remote.js");

const reply = (data, status = 200) => async (url) => (reply.url = url, new Response(JSON.stringify(data), { status }));

test("findSongs: keeps songs with a web link; every service gets an address", async () => {
  const song = { trackName: "A & B", artistName: "C", trackTimeMillis: 61000, artworkUrl100: "https://x/a.jpg", trackViewUrl: "https://music.apple.com/jp/album/1?i=2" };
  const songs = await findSongs("a&b", reply({ results: [song, { ...song, trackViewUrl: "javascript:alert(1)" }, { ...song, trackViewUrl: undefined }] }));
  assert.equal(songs.length, 1);
  assert.equal(new URL(reply.url).searchParams.get("term"), "a&b");
  assert.equal(songs[0].duration, 61);
  assert.equal(SERVICES["Apple Music"](songs[0]), song.trackViewUrl);
  for (const open of Object.values(SERVICES)) assert.equal(new URL(open(songs[0])).protocol, "https:");
  assert.equal(new URL(SERVICES.YouTube(songs[0])).searchParams.get("search_query"), "A & B C");
  await assert.rejects(findSongs("x", reply({}, 403)));
});

test("matchSpotify: asks with the names of the US store too, and leaves unknown songs without an id", async () => {
  const id = "7ovUcF5uHTBRzUpB6ZOmvt";
  const songs = [{ title: "きらり (feat. X)", artist: "藤井 風", ids: [1, 9] }, { title: "?", artist: "藤井 風", ids: [2, 9] }];
  let asked;
  await matchSpotify(songs, async (url, options) => {
    if (url.startsWith("https://itunes.apple.com/lookup")) {
      assert.equal(new URL(url).searchParams.get("id"), "1,9,2");
      return Response.json({ results: [{ wrapperType: "artist", artistId: 9, artistName: "Fujii Kaze" }, { trackId: 1, artistId: 9, trackName: "Kirari", artistName: "Fujii Kaze" }] });
    }
    asked = JSON.parse(options.body);
    return Response.json(asked.map((a) => ({ spotify_track_ids: a.artist_name === "Fujii Kaze" && a.track_name === "Kirari" ? ["bad id", id] : [] })));
  });
  assert.equal(songs[0].spotify, id);
  assert.equal(songs[0].key, `spotify:${id}`);
  assert.equal(songs[1].spotify ?? songs[1].key, undefined);
  assert.ok(asked.some((a) => a.track_name === "きらり" && a.artist_name === "藤井 風")); // without "(feat. X)"
  assert.equal(SERVICES.Spotify({ spotify: id }), `https://open.spotify.com/track/${id}`);
});

test("accepts: the song Spotify was asked for, or another edition of it, but no ad and not the song before", () => {
  const song = { spotify: "abc", before: "/com/spotify/track/old" }, report = (track, playing = true) => ({ track, playing });
  assert.equal(accepts(song, report("/com/spotify/track/abc")), true);
  assert.equal(accepts(song, report("/com/spotify/track/other-edition")), true);
  assert.equal(accepts(song, report("/com/spotify/track/old")), false);
  assert.equal(accepts(song, report("/com/spotify/track/abc", false)), false);
  assert.equal(accepts(song, report("/com/spotify/ad/1")), false);
  assert.equal(accepts({ ...song, as: "x" }, report("/com/spotify/track/abc")), false); // already playing
  assert.equal(accepts({ key: "a.mp3" }, report("/com/spotify/track/abc")), false);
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
  assert.deepEqual(withWeb([zen, video], { title: "群青", track: "/track/1" }).map((r) => r.id), [video.id, "web"]);
  assert.deepEqual(withWeb([zen], null), [zen]);
  assert.deepEqual(withWeb([zen], { title: "" }), [zen]); // connected, nothing played yet
});
