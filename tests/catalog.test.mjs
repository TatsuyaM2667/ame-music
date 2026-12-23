import assert from "node:assert/strict";
import test from "node:test";
import { renameArtist, buildCatalog, splitArtists, tally } from "../public/catalog.js";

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
