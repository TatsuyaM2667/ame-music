const SEPARATOR = /(\s*[,、/]\s*|\s+(?:feat|ft)\.?\s+)/i; // the group keeps separators when splitting

/** "A, B feat. C" -> ["A", "B", "C"], without repeats. */
export function splitArtists(text) {
  const names = text.split(SEPARATOR).filter((_, i) => i % 2 === 0).map((s) => s.trim()).filter(Boolean);
  return [...new Set(names)];
}

/** Replaces one artist in "A, B feat. C" and leaves the others and the separators as they are. */
export const renameArtist = (text, from, to) => text.split(SEPARATOR).map((s, i) => (i % 2 === 0 && s.trim() === from ? to : s)).join("");

const group = (map, key, make) => map.get(key) ?? map.set(key, make()).get(key);

/** Indexes the library by track key, album name and artist name, with the administrators' songs and edits laid over it. */
export function buildCatalog({ tracks: files, artists: images = {} }, edits = { tracks: {}, artists: {}, songs: [] }) {
  const known = new Set(files.map((t) => t.key));
  const uploaded = new Set(edits.songs?.map((s) => s.key));
  files.push(...(edits.songs ?? []).filter((s) => !known.has(s.key)).map((s) => ({ ...s, [s.apple ? "kept" : "uploaded"]: true })));
  const tracks = [];
  const removed = [];
  const byKey = new Map();
  const albums = new Map();
  const artists = new Map();
  for (const t of files) {
    if (edits.tracks[t.key]?.gone || (t.uploaded && !uploaded.has(t.key))) { // deleted for good
      t.removed = true; // for the play queue
      continue;
    }
    // The same objects are updated on every build, so the play queue shows edits too.
    t.orig ??= { title: t.title, artist: t.artist, album: t.album, art: t.art, no: t.no, year: t.year, lrc: t.lrc, lrcFrom: undefined, removed: undefined };
    Object.assign(t, t.orig, edits.tracks[t.key]);
    t.artists = splitArtists(t.artist);
    if (t.apple) { // known for likes, playlists and history, but not one of our files
      byKey.set(t.key, t);
      continue;
    }
    if (t.removed) {
      removed.push(t);
      continue;
    }
    tracks.push(t);
    byKey.set(t.key, t);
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
  return { tracks, removed, byKey, albums, artists, photos: images };
}

export const fold = (text) => text.normalize("NFKC").toLowerCase().replace(/\s/g, "");

/** The found songs that are not in the library yet, each once: services list a song again for every album it is on. */
export function unowned(found, tracks) {
  const names = (t) => t.artists.map((a) => fold(`${a}\0${t.title}`));
  const seen = new Set(tracks.flatMap(names));
  return found.filter((s) => {
    if (names(s).some((n) => seen.has(n))) return false;
    for (const n of names(s)) seen.add(n);
    return true;
  });
}

/** Puts our own files in place of the found songs that we have, so that those play from the library. */
export function preferOwn(found, tracks) {
  const own = new Map(tracks.flatMap((t) => t.artists.map((a) => [fold(`${a}\0${t.title}`), t])));
  return [...new Set(found.map((s) => s.artists.map((a) => own.get(fold(`${a}\0${s.title}`))).find(Boolean) ?? s))];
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

/**
 * A radio programme: every song once, so it lasts for days. The closer a song is to `taste` (artist name -> 0..1),
 * the earlier it tends to come. Artists who sing together with those count half. It opens with a favourite, and never
 * plays the same artist twice in a row while there is a choice.
 */
export function station(tracks, taste, random = Math.random) {
  const near = new Map(taste);
  const songs = new Map(); // artist -> how many there are
  for (const t of tracks) {
    const best = Math.max(0, ...t.artists.map((a) => taste.get(a) ?? 0));
    for (const a of t.artists) {
      near.set(a, Math.max(near.get(a) ?? 0, best / 2));
      songs.set(a, (songs.get(a) ?? 0) + 1);
    }
  }
  // A favourite's songs weigh as much as the whole library together, so one with few songs is heard as often as one with many.
  const weight = (t) => 1 + tracks.length * Math.max(0, ...t.artists.map((a) => (near.get(a) ?? 0) / songs.get(a)));
  const rest = tracks.map((t) => [random() ** (1 / weight(t)), t]).sort((a, b) => b[0] - a[0]).map(([, t]) => t); // a weighted draw
  const out = [];
  while (rest.length) {
    const last = out.at(-1)?.artists;
    const next = rest.findIndex((t) => (last ? !t.artists.some((a) => last.includes(a)) : t.artists.some((a) => taste.get(a) === 1)));
    out.push(...rest.splice(Math.max(0, next), 1));
  }
  return out;
}

// ---- Songs known by name only, from other services, see import.js ---------

/** A title without what services add to it: "(feat. X)", "- Remastered 2011". */
const bare = (title) => fold(title.replace(/\s*(?:[([（【].*|- .*(?:remaster|version|edit|mix|live).*)$/i, "")) || fold(title);

/** Reads the files of Spotify's "download your data": { plays: [{ title, artist, at }], liked: [{ title, artist }] }, newest first. */
export function readExport(files) {
  const plays = files.filter(Array.isArray).flat().map((e) => ({
    title: e?.master_metadata_track_name ?? e?.trackName, artist: e?.master_metadata_album_artist_name ?? e?.artistName,
    at: Date.parse(e?.ts ?? `${e?.endTime?.replace(" ", "T")}Z`), ms: e?.ms_played ?? e?.msPlayed,
  })).filter((p) => p.title && p.artist && p.ms >= 30_000 && p.at > 0); // counted like our own plays; podcasts have no title here
  const liked = files.flatMap((f) => (Array.isArray(f?.tracks) ? f.tracks : [])).map((t) => ({ title: t.track, artist: t.artist })).filter((t) => t.title && t.artist);
  return { plays: plays.sort((a, b) => b.at - a.at), liked };
}

/** How much each artist was heard, as [[name, n]], most first. */
export function weigh(artists) {
  const sums = new Map();
  for (const name of artists.flatMap(splitArtists)) sums.set(name, (sums.get(name) ?? 0) + 1);
  return [...sums].sort((a, b) => b[1] - a[1]).slice(0, 300);
}

/** Finds songs in `tracks` by title and artist. */
export function finder(tracks) {
  const own = new Map(tracks.flatMap((t) => t.artists.map((a) => [`${fold(a)}\0${bare(t.title)}`, t])));
  return (song) => splitArtists(song.artist).map((a) => own.get(`${fold(a)}\0${bare(song.title)}`)).find(Boolean);
}
