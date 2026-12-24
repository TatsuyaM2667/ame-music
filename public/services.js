import { splitArtists } from "./catalog.js";

// Songs and lyrics from outside the library. Both services are free, need no key, and are asked by the browser.

/** Where a song can be opened. Exact for Apple, and for Spotify when the song was matched; else the service's own search. */
export const SERVICES = {
  "Spotify": (s) => `https://open.spotify.com/${s.spotify ? `track/${s.spotify}` : `search/${words(s)}`}`,
  "Apple Music": (s) => s.url ?? `https://music.apple.com/jp/search?term=${words(s)}`,
  "YouTube Music": (s) => `https://music.youtube.com/search?q=${words(s)}`,
  "YouTube": (s) => `https://www.youtube.com/results?search_query=${words(s)}`,
  "SoundCloud": (s) => `https://soundcloud.com/search/sounds?q=${words(s)}`,
};
const words = (s) => encodeURIComponent(`${s.title} ${s.artist}`);

async function get(url, fetcher = fetch, options) {
  const res = await fetcher(url, { signal: AbortSignal.timeout(20_000), ...options });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** Songs in Apple's catalogue that match the text. */
export async function findSongs(text, fetcher) {
  const query = new URLSearchParams({ term: text, media: "music", entity: "song", country: "JP", limit: 25 });
  const found = await get(`https://itunes.apple.com/search?${query}`, fetcher);
  return (found?.results ?? []).filter((s) => s.trackViewUrl?.startsWith("https://")).map((s) => ({
    title: s.trackName, artist: s.artistName, album: s.collectionName ?? "", duration: (s.trackTimeMillis ?? 0) / 1000,
    art: s.artworkUrl100?.replace("100x100bb", "512x512bb") ?? null, url: s.trackViewUrl, artists: splitArtists(s.artistName), ids: [s.trackId, s.artistId],
  }));
}

const plain = (title) => title.replace(/\s*[([（](feat|with|from|prod)\b.*?[)\]）]/gi, "").trim();

/** Finds the songs on Spotify and sets `spotify` to the id there, and the `key` that goes with it. New and rare songs stay without one. */
export async function matchSpotify(songs, fetcher) {
  if (!songs.length) return;
  // ListenBrainz knows Spotify's names, which for Japanese artists are mostly the ones in Apple's US store.
  const us = await get(`https://itunes.apple.com/lookup?country=US&id=${[...new Set(songs.flatMap((s) => s.ids))].join()}`, fetcher);
  const abroad = new Map((us?.results ?? []).map((r) => [r.trackId ?? r.artistId, r]));
  const tries = songs.flatMap((song) => {
    const track = abroad.get(song.ids[0]), artist = abroad.get(song.ids[1]);
    const titles = new Set([song.title, track?.trackName ?? song.title].flatMap((t) => [t, plain(t)]));
    return [...new Set([artist?.artistName ?? track?.artistName ?? song.artist, song.artist])]
      .flatMap((name) => [...titles].map((title) => ({ song, ask: { artist_name: name, track_name: title, release_name: "" } })));
  });
  const found = await get("https://labs.api.listenbrainz.org/spotify-id-from-metadata/json", fetcher,
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(tries.map((t) => t.ask)) });
  tries.forEach(({ song }, i) => (song.spotify ??= found?.[i]?.spotify_track_ids?.find((id) => /^[0-9A-Za-z]{22}$/.test(id))));
  for (const s of songs) if (s.spotify) s.key = `spotify:${s.spotify}`;
}

/** LRC text (or plain lyrics) for a song that plays in another app, or null. */
export async function findLyrics({ title, artist, duration }, fetcher) {
  if (!title || !artist) return null;
  const query = new URLSearchParams({ track_name: title, artist_name: artist });
  if (duration) query.set("duration", Math.round(duration));
  const found = await get(`https://lrclib.net/api/get?${query}`, fetcher);
  return found?.syncedLyrics || found?.plainLyrics || null;
}

/** The service behind a page address, or null. */
export function serviceOf(url) {
  const host = URL.canParse(url) ? new URL(url).hostname : "";
  return { "open.spotify.com": "Spotify", "music.apple.com": "Apple Music", "music.youtube.com": "YouTube Music",
    "www.youtube.com": "YouTube", "soundcloud.com": "SoundCloud" }[host] ?? null;
}
