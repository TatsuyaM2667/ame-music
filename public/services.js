import { splitArtists } from "./catalog.js";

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
  return (found?.results ?? []).filter((s) => Number.isInteger(s.trackId)).map((s) => ({
    key: `apple:${s.trackId}`, apple: String(s.trackId),
    title: s.trackName, artist: s.artistName, album: s.collectionName ?? "", duration: (s.trackTimeMillis ?? 0) / 1000,
    art: s.artworkUrl100?.replace("100x100bb", "512x512bb") ?? null, artists: splitArtists(s.artistName),
  }));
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
