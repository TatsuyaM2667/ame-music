import { fold, splitArtists } from "./catalog.js";
import { parseLrc } from "./lyrics.js";

// Songs and lyrics from outside the library. Both services are free, need no key, and are asked by the browser.

/** Where a song can be opened. Exact for songs from Apple; else the service's own search. */
export const SERVICES = {
  "Apple Music": (s) => (s.apple ? `https://music.apple.com/jp/song/${s.apple}` : `https://music.apple.com/jp/search?term=${words(s)}`),
  "Spotify": (s) => `https://open.spotify.com/search/${words(s)}`,
  "YouTube Music": (s) => `https://music.youtube.com/search?q=${words(s)}`,
  "YouTube": (s) => `https://www.youtube.com/results?search_query=${words(s)}`,
  "SoundCloud": (s) => `https://soundcloud.com/search/sounds?q=${words(s)}`,
};
const words = (s) => encodeURIComponent(`${s.title} ${s.artist}`);

async function get(url, fetcher = fetch, options, tries = 3) {
  const res = await fetcher(url, { signal: AbortSignal.timeout(20_000), ...options });
  if (res.status === 404) return null;
  if (res.status === 429 && tries > 1) { // asked too often
    await new Promise((done) => setTimeout(done, 5000));
    return get(url, fetcher, options, tries - 1);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// ---- Apple's catalogue ---------------------------------------------------

const answers = new Map(); // of this visit: Apple allows about 20 questions a minute
function apple(what, params, fetcher) {
  const url = `https://itunes.apple.com/${what}?${new URLSearchParams({ ...params, country: "JP", lang: "ja_jp" })}`;
  if (fetcher) return get(url, fetcher);
  if (!answers.has(url)) answers.set(url, get(url).catch((err) => { answers.delete(url); throw err; }));
  return answers.get(url);
}

const art = (r) => r.artworkUrl100?.replace("100x100bb", "512x512bb") ?? null;
const song = (r) => ({
  key: `apple:${r.trackId}`, apple: String(r.trackId), title: r.trackName, artist: r.artistName, album: r.collectionName ?? "", albumId: r.collectionId,
  duration: (r.trackTimeMillis ?? 0) / 1000, art: art(r), artists: splitArtists(r.artistName),
});
const record = (r) => ({ id: r.collectionId, name: r.collectionName, artist: r.artistName, art: art(r), year: Number(r.releaseDate?.slice(0, 4)) || undefined, count: r.trackCount });

/** Sorts what Apple sent into songs, albums and artists. */
function sort(found) {
  const results = found?.results ?? [];
  // An artist's own entry says "Yorushika" where the songs say 「ヨルシカ」.
  const names = new Map(results.filter((r) => r.wrapperType !== "artist" && splitArtists(r.artistName ?? "").length === 1).map((r) => [r.artistId, r.artistName]));
  return {
    songs: results.filter((r) => r.kind === "song" && Number.isInteger(r.trackId)).map(song),
    albums: results.filter((r) => r.wrapperType === "collection" && r.collectionType === "Album").map(record),
    artists: results.filter((r) => r.wrapperType === "artist").map((r) => ({ id: r.artistId, name: names.get(r.artistId) ?? r.artistName, genre: r.primaryGenreName })),
  };
}

/** Songs, albums and artists that match the text. */
export const findMusic = async (text, fetcher) => sort(await apple("search", { term: text, media: "music", entity: "song,album,musicArtist", limit: 50 }, fetcher));

/** An album with its songs in order, or null. */
export async function findAlbum(id, fetcher) {
  const { albums, songs } = sort(await apple("lookup", { id, entity: "song", limit: 200 }, fetcher));
  return albums[0] ? { ...albums[0], songs } : null;
}

/** The album of that name by that artist, or null. */
export async function findAlbumByName(name, artist, fetcher) {
  const { albums } = sort(await apple("search", { term: `${name} ${artist}`, media: "music", entity: "album", limit: 10 }, fetcher));
  const hit = albums.find((a) => sameAlbum(a.name, name) && (fold(a.artist).includes(fold(artist)) || fold(artist).includes(fold(a.artist))));
  return hit ? findAlbum(hit.id, fetcher) : null;
}

const bare = (name) => fold(name.replace(/ - (Single|EP)$/i, ""));
export const sameAlbum = (a, b) => bare(a) === bare(b);

/** What Apple has of an artist: { name, genre, songs (best known first), albums (newest first) }, or null. */
export async function findArtist(name, fetcher) {
  const found = await apple("search", { term: name, media: "music", entity: "song,album", limit: 25 }, fetcher);
  const id = found?.results?.find((r) => fold(r.artistName ?? "") === fold(name))?.artistId; // the artist's own entry may be in Latin letters
  if (!id) return null;
  const [songs, albums] = await Promise.all(["song", "album"].map((entity) => apple("lookup", { id, entity, limit: entity === "song" ? 50 : 200 }, fetcher)));
  return { ...sort(songs).artists[0], songs: sort(songs).songs, albums: sort(albums).albums.sort((a, b) => (b.year ?? 0) - (a.year ?? 0)) };
}

/** The songs that sell best in Japan's iTunes Store. */
export async function topSongs(fetcher = fetch) {
  const feed = await get("https://itunes.apple.com/jp/rss/topsongs/limit=25/json", fetcher);
  const ids = (feed?.feed?.entry ?? []).map((e) => e.id?.attributes?.["im:id"]).filter(Boolean);
  if (!ids.length) return [];
  const { songs } = sort(await apple("lookup", { id: ids.join() }, fetcher === fetch ? undefined : fetcher));
  return ids.map((id) => songs.find((s) => s.apple === id)).filter(Boolean);
}

// ---- Lyrics --------------------------------------------------------------

const plain = (title) => title.replace(/\s*[([（【].*$/, "").trim() || title;
const tight = (name) => name.replace(/(?<=[^\x00-\x7F])\s+|\s+(?=[^\x00-\x7F])/g, ""); // "Official 髭男dism" is "Official髭男dism" there

/** LRC text for a song, or its plain lyrics when nobody timed them, or null. */
export async function findLyrics({ title, artist, duration }, fetcher) {
  if (!title || !artist || artist === "Unknown") return null;
  const query = new URLSearchParams({ track_name: title, artist_name: artist });
  if (duration) query.set("duration", Math.round(duration));
  const exact = await get(`https://lrclib.net/api/get?${query}`, fetcher);
  if (exact?.syncedLyrics) return exact.syncedLyrics;
  const [name, singer] = [plain(title), tight(splitArtists(artist)[0] ?? artist)];
  const found = (await get(`https://lrclib.net/api/search?${new URLSearchParams({ q: `${name} ${singer}` })}`, fetcher) ?? [])
    .filter((x) => fold(plain(x.trackName ?? "")) === fold(name) && fold(x.artistName ?? "").includes(fold(singer)));
  const timed = found.find((x) => x.syncedLyrics && (!duration || Math.abs(x.duration - duration) <= 2)); // another length is another recording
  return timed?.syncedLyrics ?? exact?.plainLyrics ?? found.find((x) => x.plainLyrics)?.plainLyrics ?? null;
}

export const isTimed = (lrc) => parseLrc(lrc).synced;

/** The service behind a page address, or null. */
export function serviceOf(url) {
  const host = URL.canParse(url) ? new URL(url).hostname : "";
  return { "open.spotify.com": "Spotify", "music.apple.com": "Apple Music", "music.youtube.com": "YouTube Music",
    "www.youtube.com": "YouTube", "soundcloud.com": "SoundCloud", "music.amazon.co.jp": "Amazon Music", "music.amazon.com": "Amazon Music", "music.line.me": "LINE MUSIC" }[host] ?? null;
}
