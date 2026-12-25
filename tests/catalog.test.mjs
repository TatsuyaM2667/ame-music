import assert from "node:assert/strict";
import test from "node:test";
import { renameArtist, buildCatalog, splitArtists, station, tally, preferOwn, unowned } from "../public/catalog.js";

const track = (key, artist, album) => ({ key, title: key, artist, album, art: null, added: 1 });

test("splitArtists", () => {
  assert.deepEqual(splitArtists("OneRepublic, Alesso"), ["OneRepublic", "Alesso"]);
  assert.deepEqual(splitArtists("*Luna feat. Nenne"), ["*Luna", "Nenne"]);
  assert.deepEqual(splitArtists("n-buna, n-buna"), ["n-buna"]);
  assert.deepEqual(splitArtists("Mrs.GREEN APPLE"), ["Mrs.GREEN APPLE"]);
});

test("albums: guests keep the owner, mixed ones say so, Unknown is not an album", () => {
  const c = buildCatalog({ tracks: [
    track("1", "A", "X"), track("2", "A, B", "X"), track("3", "C", "V"), track("4", "D", "V"), track("5", "A", "Unknown"),
  ] });
  assert.deepEqual([...c.albums.keys()], ["X", "V"]);
  assert.equal(c.albums.get("X").artist, "A");
  assert.equal(c.albums.get("V").artist, "さまざまなアーティスト");
  assert.equal(c.artists.get("A").tracks.length, 3);
  assert.deepEqual([...c.artists.get("B").albums].map((a) => a.name), ["X"]);
  assert.deepEqual(tally([{ key: "1", n: 2 }, { key: "2", n: 3 }, { key: "gone", n: 9 }], c.byKey, (t) => t.artists),
    [{ name: "A", n: 5 }, { name: "B", n: 3 }]);
});

test("edits: names, order, pictures and years apply, and come off again", () => {
  const library = { tracks: [track("1", "A", "X"), track("2", "A", "X"), track("3", "A", "X"), track("4", "A", "Y")], artists: { A: "old" } };
  const tracks = { 2: { title: "Two", no: 1, year: 2020 }, 4: { album: "X", art: "u/1" } };
  const c = buildCatalog(library, { tracks, artists: { A: { photo: "new", bio: "b" } } });
  assert.deepEqual([...c.albums.keys()], ["X"]);
  assert.deepEqual(c.albums.get("X").tracks.map((t) => t.title), ["Two", "1", "3", "4"]);
  assert.equal(c.albums.get("X").year, 2020);
  assert.equal(c.byKey.get("4").art, "u/1");
  assert.equal(c.artists.get("A").image, "new");
  const plain = buildCatalog(library);
  assert.deepEqual([...plain.albums.keys()], ["X", "Y"]);
  assert.deepEqual(plain.albums.get("X").tracks.map((t) => t.title), ["1", "2", "3"]);
  assert.equal(plain.albums.get("X").year, undefined);
});

test("renameArtist: changes only that artist and keeps the separators", () => {
  assert.equal(renameArtist("A feat. B、C / A", "A", "Z"), "Z feat. B、C / Z");
  assert.equal(renameArtist("AB, A", "A", "Z"), "AB, Z");
  assert.equal(renameArtist("AB", "A", "Z"), "AB");
});

test("added songs join the library, removed ones leave it, and both can be undone", () => {
  const library = { tracks: [track("1", "A", "X"), track("2", "B", "X")] };
  const none = { tracks: {}, artists: {}, songs: [] };
  const songs = [{ ...track("new", "C", "Y"), year: 2020 }];
  const c = buildCatalog(library, { ...none, songs, tracks: { 2: { removed: true } } });
  assert.deepEqual(c.tracks.map((t) => t.key), ["1", "new"]);
  assert.deepEqual(c.removed.map((t) => t.key), ["2"]);
  assert.equal(c.byKey.has("2") || c.artists.has("B"), false);
  assert.equal(c.albums.get("Y").year, 2020);
  const d = buildCatalog(library, { ...none, tracks: { 1: { gone: true } } }); // the files of 1 and "new" were deleted
  assert.deepEqual([d.tracks.map((t) => t.key), d.removed, c.tracks.map((t) => t.removed)], [["2"], [], [true, true]]);
  assert.equal(buildCatalog(library, { ...none, songs }).byKey.get("new"), c.byKey.get("new")); // the same object, for the queue
  assert.deepEqual(buildCatalog(library, none).tracks.map((t) => t.key), ["1", "2"]);
});

test("station: every song once, close artists first, and no artist twice in a row while there is a choice", () => {
  const tracks = [];
  for (let i = 0; i < 100; i++) tracks.push(track(`far${i}`, `F${i}`, ""));
  for (let i = 0; i < 10; i++) tracks.push(track(`seed${i}`, "S", ""), track(`friend${i}`, "P", ""));
  tracks.push(track("duet", "S, P", ""));
  buildCatalog({ tracks });
  let x = 1;
  const random = () => (x = (x * 48271) % 2147483647) / 2147483647; // the same numbers every run
  const list = station(tracks, new Map([["S", 1]]), random);
  assert.equal(new Set(list).size, tracks.length);
  assert.ok(list[0].artists.includes("S"));
  assert.equal(list.some((t, i) => i && t.artists.some((a) => list[i - 1].artists.includes(a))), false);
  const place = (name) => { const at = list.flatMap((t, i) => (t.key.startsWith(name) ? [i] : [])); return at.reduce((a, b) => a + b) / at.length; };
  assert.ok(place("seed") < place("far") && place("friend") < place("far"));
  assert.equal(station([], new Map()).length, 0);
  assert.equal(station(tracks.filter((t) => t.artist === "S"), new Map()).length, 10); // no choice
});

test("songs from Apple Music: known by key, not part of the library, and hidden from the search when we own them", () => {
  const library = { tracks: [track("Lemon", "米津玄師", "X"), track("青と夏", "Mrs.GREEN APPLE", "Y")] };
  const c = buildCatalog(library, { tracks: {}, artists: {}, songs: [{ ...track("apple:1", "New, 米津玄師", "Z"), apple: "1" }] });
  assert.equal(c.byKey.get("apple:1").kept, true);
  assert.equal(c.tracks.length, 2);
  assert.equal(c.albums.has("Z") || c.artists.has("New"), false);
  const found = [["LEMON", "米津 玄師"], ["青と夏", "Mrs. GREEN APPLE"], ["感電", "米津玄師"], ["感電", "米津玄師"], ["Lemon", "Someone"]]
    .map(([title, artist]) => ({ title, artist, artists: splitArtists(artist) }));
  assert.deepEqual(unowned(found, c.tracks), [found[2], found[4]]);
});

test("preferOwn: a song that we have plays from our own file, once", () => {
  const own = { title: "群青", artists: ["YOASOBI"] }, other = { title: "夜に駆ける", artists: ["YOASOBI"] };
  assert.deepEqual(preferOwn([{ title: "群青 ", artists: ["YOASOBI"] }, other, { title: "群青", artists: ["yoasobi"] }], [own]), [own, other]);
});
