/** "A, B feat. C" -> ["A", "B", "C"], without repeats. */
export function splitArtists(text) {
  const names = text.split(/\s*[,、/]\s*|\s+(?:feat|ft)\.?\s+/i).map((s) => s.trim()).filter(Boolean);
  return [...new Set(names)];
}

const group = (map, key, make) => map.get(key) ?? map.set(key, make()).get(key);

/** Indexes the library by track key, album name and artist name. */
export function buildCatalog({ tracks, artists: images = {} }) {
  const byKey = new Map();
  const albums = new Map();
  const artists = new Map();
  for (const t of tracks) {
    byKey.set(t.key, t);
    t.artists = splitArtists(t.artist);
    // Files without an album tag say "Unknown"; that is not an album.
    const album = t.album && t.album !== "Unknown"
      ? group(albums, t.album, () => ({ name: t.album, tracks: [], art: null, added: 0 }))
      : null;
    if (album) {
      album.tracks.push(t);
      album.art ??= t.art;
      album.added = Math.max(album.added, t.added ?? 0);
    }
    for (const name of t.artists) {
      const artist = group(artists, name, () => ({ name, image: images[name] ?? null, art: null, tracks: [], albums: new Set() }));
      artist.tracks.push(t);
      artist.art ??= t.art;
      if (album) artist.albums.add(album);
    }
  }
  for (const album of albums.values()) {
    const names = new Set(album.tracks.map((t) => t.artist));
    // An artist on every track owns the album even when some tracks add guests.
    const owner = album.tracks[0].artists.find((a) => album.tracks.every((t) => t.artists.includes(a)));
    album.artist = names.size === 1 ? album.tracks[0].artist : owner ?? "さまざまなアーティスト";
  }
  return { tracks, byKey, albums, artists };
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
