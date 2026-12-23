const SEPARATOR = /(\s*[,、/]\s*|\s+(?:feat|ft)\.?\s+)/i; // the group keeps separators when splitting

/** "A, B feat. C" -> ["A", "B", "C"], without repeats. */
export function splitArtists(text) {
  const names = text.split(SEPARATOR).filter((_, i) => i % 2 === 0).map((s) => s.trim()).filter(Boolean);
  return [...new Set(names)];
}

/** Replaces one artist in "A, B feat. C" and leaves the others and the separators as they are. */
export const renameArtist = (text, from, to) => text.split(SEPARATOR).map((s, i) => (i % 2 === 0 && s.trim() === from ? to : s)).join("");

const group = (map, key, make) => map.get(key) ?? map.set(key, make()).get(key);

/** Indexes the library by track key, album name and artist name, with the administrators' edits laid over it. */
export function buildCatalog({ tracks, artists: images = {} }, edits = { tracks: {}, artists: {} }) {
  const byKey = new Map();
  const albums = new Map();
  const artists = new Map();
  for (const t of tracks) {
    // The same objects are updated on every build, so the play queue shows edits too.
    t.orig ??= { title: t.title, artist: t.artist, album: t.album, art: t.art, no: undefined, year: undefined };
    Object.assign(t, t.orig, edits.tracks[t.key]);
    byKey.set(t.key, t);
    t.artists = splitArtists(t.artist);
    // Files without an album tag say "Unknown"; that is not an album.
    const album = t.album && t.album !== "Unknown"
      ? group(albums, t.album, () => ({ name: t.album, tracks: [], art: null, added: 0, year: undefined }))
      : null;
    if (album) {
      album.tracks.push(t);
      album.art ??= t.art;
      album.year ??= t.year;
      album.added = Math.max(album.added, t.added ?? 0);
    }
    for (const name of t.artists) {
      const artist = group(artists, name, () => ({ name, photo: images[name] ?? null, edit: edits.artists[name] ?? {}, image: edits.artists[name]?.photo ?? images[name] ?? null, art: null, tracks: [], albums: new Set() }));
      artist.tracks.push(t);
      artist.art ??= t.art;
      if (album) artist.albums.add(album);
    }
  }
  for (const album of albums.values()) {
    album.tracks.sort((a, b) => (a.no ?? Infinity) - (b.no ?? Infinity) || 0); // Infinity - Infinity is NaN
    const names = new Set(album.tracks.map((t) => t.artist));
    // An artist on every track owns the album even when some tracks add guests.
    const owner = album.tracks[0].artists.find((a) => album.tracks.every((t) => t.artists.includes(a)));
    album.artist = names.size === 1 ? album.tracks[0].artist : owner ?? "さまざまなアーティスト";
  }
  return { tracks, byKey, albums, artists, photos: images };
}

/** Sums per-track counts [{ key, n }] by whatever names `namesOf` gives a track, highest first. */
export function tally(counts, byKey, namesOf) {
  const sums = new Map();
  for (const { key, n } of counts) {
    const track = byKey.get(key);
    if (track) for (const name of namesOf(track)) sums.set(name, (sums.get(name) ?? 0) + n);
  }
  return [...sums].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n);
}
