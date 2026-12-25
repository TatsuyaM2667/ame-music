import assert from "node:assert/strict";
import test from "node:test";
import { SERVICES, findArtist, findLyrics, findMusic, sameAlbum, serviceOf } from "../public/services.js";

// remote.js needs a page: just enough of one to load it.
globalThis.document = { getElementById: () => new EventTarget() };
globalThis.addEventListener = () => {};
globalThis.setInterval = () => {}; // its clock would keep the test running
globalThis.fetch = async () => new Response(Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0), { headers: { "content-type": "application/wasm" } }); // an empty module
const { accepts, advice, choose, merge, musical, withWeb } = await import("../public/remote.js");

const reply = (data, status = 200) => async (url) => (reply.url = url, new Response(JSON.stringify(data), { status }));

test("findMusic: songs with the key and address that belong to their id, albums and artists", async () => {
  const song = { wrapperType: "track", kind: "song", artistId: 7, trackId: 1528119630, trackName: "A & B", artistName: "ヨルシカ", trackTimeMillis: 61000, artworkUrl100: "https://x/a.jpg" };
  const { songs, albums, artists } = await findMusic("a&b", reply({ results: [song, { ...song, trackId: undefined },
    { wrapperType: "collection", collectionType: "Album", collectionId: 5, collectionName: "N", artistName: "ヨルシカ", artistId: 7, releaseDate: "2019-04-10T07:00:00Z" },
    { wrapperType: "artist", artistName: "Yorushika", artistId: 7 }] }));
  assert.equal(songs.length, 1);
  assert.equal(new URL(reply.url).searchParams.get("term"), "a&b");
  assert.deepEqual([songs[0].duration, songs[0].apple, songs[0].key], [61, "1528119630", "apple:1528119630"]);
  assert.deepEqual([albums[0].id, albums[0].year, artists[0].name], [5, 2019, "ヨルシカ"]);
  assert.equal(SERVICES["Apple Music"](songs[0]), "https://music.apple.com/jp/song/1528119630");
  for (const open of Object.values(SERVICES)) assert.equal(new URL(open(songs[0])).protocol, "https:");
  assert.equal(new URL(SERVICES.YouTube(songs[0])).searchParams.get("search_query"), "A & B ヨルシカ");
  await assert.rejects(findMusic("x", reply({}, 403)));
  assert.equal(await findArtist("別の人", reply({ results: [song] })), null); // nobody of that name
});

test("sameAlbum: Apple marks singles in the name", () => {
  assert.equal(sameAlbum("晴る - Single", "晴る"), true);
  assert.equal(sameAlbum("Plagiarism", "創作"), false);
});

test("accepts: only the song the service was asked for, once, and only when it sounds", () => {
  const song = { apple: "1", by: "apple" }, report = { service: "apple", track: "1", playing: true };
  assert.equal(accepts(song, report), true);
  assert.equal(accepts(song, { ...report, track: "2" }), false);
  assert.equal(accepts(song, { ...report, playing: false }), false);
  assert.equal(accepts({ ...song, as: "1" }, report), false); // already playing
  assert.equal(accepts({ key: "a.mp3" }, report), false);
  assert.equal(accepts(song, undefined), false);
  assert.equal(accepts(song, { ...report, signedOut: true }), false); // Spotify may have the whole song
  assert.equal(accepts({ ...song, preview: true }, { ...report, signedOut: true }), true);
  const other = { apple: "1", by: "spotify", spotify: "x" };
  assert.equal(accepts(other, { service: "spotify", track: "/track/x", playing: true }), true);
  assert.equal(accepts(other, { service: "spotify", track: "/ad/", playing: true }), false);
  assert.equal(accepts(other, report), false);
});

test("findLyrics: timed before plain, another spelling only for the same song and length, null when unknown", async () => {
  const song = { title: "歌 (feat. X)", artist: "Official 髭男dism", duration: 100.4 };
  const answer = (exact, found = []) => async (url) => {
    reply.url = url;
    return url.includes("/api/get?") ? new Response(JSON.stringify(exact), { status: exact ? 200 : 404 }) : Response.json(found);
  };
  assert.equal(await findLyrics(song, answer({ syncedLyrics: "[00:01.00]x", plainLyrics: "x" })), "[00:01.00]x");
  assert.equal(new URL(reply.url).searchParams.get("duration"), "100");
  assert.equal(await findLyrics(song, answer({ syncedLyrics: null, plainLyrics: "x" })), "x");
  assert.equal(await findLyrics(song, answer(null)), null);
  assert.equal(new URL(reply.url).searchParams.get("q"), "歌 Official髭男dism");
  const near = { trackName: "歌", artistName: "Official髭男dism", duration: 101, syncedLyrics: "[00:02.00]y", plainLyrics: "y" };
  assert.equal(await findLyrics(song, answer(null, [{ ...near, trackName: "別の歌", syncedLyrics: "[00:01.00]z" }, near])), "[00:02.00]y");
  assert.equal(await findLyrics(song, answer(null, [{ ...near, duration: 140 }])), "y"); // the words fit, the times do not
  assert.equal(await findLyrics({ title: "a video", artist: "" }, () => assert.fail("asked without an artist")), null);
});

test("advice: a refused licence is the browser's fault, a missing song is not", () => {
  assert.match(advice("MEDIA_LICENSE"), /ブラウザを最新版/);
  assert.match(advice("MEDIA_SESSION", "NotSupportedError: Operation is not supported"), /イコライザー/);
  assert.match(advice("NOT_FOUND"), /この曲は/);
  assert.match(advice("SOMETHING"), /SOMETHING/);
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

test("musical: browsers and video players only with a music service or an audio file", () => {
  const zen = { id: "org.mpris.MediaPlayer2.firefox.instance_1_45", app: "Mozilla zen" }, vlc = { id: "org.mpris.MediaPlayer2.vlc", app: "VLC media player" };
  for (const url of ["https://music.apple.com/jp/album/1", "https://open.spotify.com/track/x", "https://music.youtube.com/watch?v=1"]) assert.equal(musical({ ...zen, url }), true, url);
  for (const url of ["https://www.youtube.com/watch?v=1", "https://x.com/home", "", undefined]) assert.equal(musical({ ...zen, url }), false, url);
  assert.equal(musical({ id: "org.mpris.MediaPlayer2.chromium.instance2", app: "Chrome", url: "" }), false);
  assert.equal(musical({ ...vlc, url: "file:///m/a.flac" }), true);
  assert.equal(musical({ ...vlc, url: "file:///m/a.mp4" }), false);
  assert.equal(musical({ id: "org.mpris.MediaPlayer2.spotify", app: "Spotify", url: "" }), true);
});

test("the web player's song is shown once, as the add-on reports it", () => {
  const zen = { id: "org.mpris.MediaPlayer2.firefox.1", title: "群青", url: "" };
  const video = { id: "org.mpris.MediaPlayer2.firefox.2", title: "MV", url: "https://www.youtube.com/watch?v=1" };
  assert.deepEqual(withWeb([zen, video], { service: "apple", title: "群青", track: "1" }).map((r) => r.id), [video.id, "web"]);
  assert.deepEqual(withWeb([zen], null), [zen]);
  assert.deepEqual(withWeb([zen], { service: "apple", title: "" }), [zen]); // connected, nothing played yet
  assert.equal(withWeb([], { service: "spotify", title: "群青", track: "/track/x" })[0].app, "Spotify");
});
