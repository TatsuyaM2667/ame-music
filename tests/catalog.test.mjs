import assert from "node:assert/strict";
import test from "node:test";
import { buildCatalog, splitArtists, tally } from "../public/catalog.js";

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
