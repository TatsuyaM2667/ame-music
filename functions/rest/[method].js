// The library for other music apps, in the Subsonic API with its OpenSubsonic additions: https://opensubsonic.netlify.app
// Members sign in with the key from their account page. Only songs in R2 are offered: Apple Music's cannot be passed on.
import { createHash } from "node:crypto";
import { buildCatalog } from "../../public/catalog.js";
import { parseLrc } from "../../public/lyrics.js";
import { isArt, keyOf, readEdits, sendFile } from "../../server/lib.js";
import { TYPES } from "../api/admin/songs.js";
import * as likes from "../api/likes.js";
import * as playlists from "../api/playlists/[[id]].js";
import * as plays from "../api/plays.js";

class Problem extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
const missing = () => new Problem(70, "見つかりません");

// ---- Answers -----------------------------------------------------------

const BASE = { status: "ok", version: "1.16.1", type: "ame-music", serverVersion: "1", openSubsonic: true };
const OPEN = { "access-control-allow-origin": "*", "cache-control": "no-store" }; // web players elsewhere; no cookie counts here

const escape = (v) => String(v).replace(/[<>&"]/g, (c) => `&#${c.charCodeAt(0)};`).replace(/[^\t\n\r\u0020-\uFFFD]/g, "");
function xml(name, value) {
  if (Array.isArray(value)) return value.map((v) => xml(name, v)).join("");
  if (typeof value !== "object") return `<${name}>${escape(value)}</${name}>`;
  const known = Object.entries(value).filter(([, v]) => v !== undefined && v !== null);
  const attributes = known.filter(([k, v]) => typeof v !== "object" && k !== "value").map(([k, v]) => ` ${k}="${escape(v)}"`).join("");
  return `<${name}${attributes}>${escape(value.value ?? "")}${known.filter(([, v]) => typeof v === "object").map(([k, v]) => xml(k, v)).join("")}</${name}>`;
}

function answer(q, data) {
  const content = { ...BASE, ...data };
  if (q.get("f") === "json") return Response.json({ "subsonic-response": content }, { headers: OPEN });
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>${xml("subsonic-response", { xmlns: "http://subsonic.org/restapi", ...content })}`,
    { headers: { ...OPEN, "content-type": "text/xml; charset=utf-8" } });
}

// ---- Who is asking -----------------------------------------------------

const md5 = (text) => createHash("md5").update(text).digest("hex");

/** Wrong keys are not counted like wrong passwords: 128 random bits cannot be guessed, and a badly set up app would lock its owner out of the site. */
async function member(q, env) {
  const find = (column, value) => env.DB.prepare(`SELECT id, name, admin, api_key FROM users WHERE ${column} = ? AND api_key IS NOT NULL`).bind(value).first();
  if (q.has("apiKey")) {
    if (q.has("u")) throw new Problem(43, "apiKeyとuは同時に使えません");
    return (await find("api_key", q.get("apiKey"))) ?? Promise.reject(new Problem(44, "キーが正しくありません"));
  }
  if (!q.get("u") || !(q.has("t") || q.has("p"))) throw new Problem(10, "ユーザー名とキーが必要です");
  const user = await find("name_key", keyOf(q.get("u")));
  const plain = () => (q.get("p").startsWith("enc:") ? Buffer.from(q.get("p").slice(4), "hex").toString() : q.get("p"));
  const right = user && (q.has("t") ? q.get("t").toLowerCase() === md5(user.api_key + (q.get("s") ?? "")) : plain() === user.api_key);
  if (!right) throw new Problem(40, "ユーザー名かキーが違います。パスワードには、アカウントの画面のキーを入れてください");
  return user;
}

// ---- The library -------------------------------------------------------

let kept = {}; // stays with this worker: parsing and building take most of the processor time a request may use
async function readCatalog(env) {
  const [object, edits] = await Promise.all([
    env.MUSIC.get(env.LIBRARY_KEY ?? "library.json", kept.etag ? { onlyIf: { etagDoesNotMatch: kept.etag } } : {}), readEdits(env)]);
  if (!object) throw missing();
  if (object.body) kept = { etag: object.etag, files: await object.json() }; // no body: still the one we have
  const now = JSON.stringify(edits);
  if (kept.edits !== now) Object.assign(kept, { edits: now, catalog: buildCatalog(kept.files, edits) });
  return kept.catalog;
}

// Names and file names as ids that are safe in addresses and file names.
const idOf = (kind, text) => kind + Buffer.from(text).toString("base64url");
const nameOf = (kind, id) => (id?.startsWith(kind) ? Buffer.from(id.slice(kind.length), "base64url").toString() : undefined);
const ARTIST = "ar-", ALBUM = "al-", SONG = "so-";

const iso = (ms) => new Date(ms ?? 0).toISOString();
const seconds = (tracks) => Math.round(tracks.reduce((sum, t) => sum + t.duration, 0));

function shapes(cat, liked) {
  const star = (kind, id) => (liked.has(`${kind}:${id}`) ? iso(liked.get(`${kind}:${id}`)) : undefined);
  const artistId = (name) => (cat.artists.has(name) ? idOf(ARTIST, name) : undefined);
  const song = (t) => {
    const album = cat.albums.get(t.album), suffix = t.key.split(".").pop().toLowerCase();
    return {
      id: idOf(SONG, t.key), parent: album && idOf(ALBUM, album.name), isDir: false, title: t.title, album: album?.name, artist: t.artist,
      track: t.no ?? undefined, year: t.year ?? undefined, coverArt: t.art ?? undefined, contentType: TYPES[suffix] ?? "audio/mpeg", suffix,
      duration: Math.round(t.duration), path: `${t.artist}/${album?.name ?? "-"}/${t.title}.${suffix}`.replace(/[\\:*?"<>|]/g, "_"), isVideo: false, created: iso(t.added),
      starred: star("track", t.key), albumId: album && idOf(ALBUM, album.name), artistId: artistId(t.artists[0]), type: "music", mediaType: "song",
      artists: t.artists.filter(artistId).map((name) => ({ id: artistId(name), name })), displayArtist: t.artist,
    };
  };
  const album = (a) => ({
    id: idOf(ALBUM, a.name), name: a.name, title: a.name, album: a.name, isDir: true, artist: a.artist, artistId: artistId(a.artist), coverArt: a.art ?? undefined,
    songCount: a.tracks.length, duration: seconds(a.tracks), created: iso(a.added), year: a.year ?? undefined, starred: star("album", a.name),
  });
  const artist = (a) => ({ id: idOf(ARTIST, a.name), name: a.name, coverArt: a.image ? `photo-${a.image}` : a.art ?? undefined, albumCount: a.albums.size, starred: star("artist", a.name) });
  return { song, album, artist };
}

// ---- Methods -----------------------------------------------------------

/** What every method gets: q (parameters), user, env, request, cat, song/album/artist (shapes), run (one of the site's own functions). */
const METHODS = {
  ping: () => ({}),
  getLicense: () => ({ license: { valid: true } }),
  getMusicFolders: () => ({ musicFolders: { musicFolder: [{ id: 1, name: "AME Music" }] } }),
  getUser: ({ user }) => ({ user: { username: user.name, scrobblingEnabled: true, adminRole: false, settingsRole: false, downloadRole: true, uploadRole: false,
    playlistRole: true, coverArtRole: false, commentRole: false, podcastRole: false, streamRole: true, jukeboxRole: false, shareRole: false, folder: [1] } }),
  getGenres: () => ({ genres: { genre: [] } }),

  getArtists: (x) => ({ artists: { ignoredArticles: "", index: indexes(x) } }),
  getIndexes: (x) => ({ indexes: { ignoredArticles: "", lastModified: 0, index: indexes(x) } }),
  getArtist: ({ q, cat, artist, album }) => {
    const a = cat.artists.get(nameOf(ARTIST, q.get("id"))) ?? fail();
    return { artist: { ...artist(a), album: [...a.albums].map(album) } };
  },
  getAlbum: ({ q, cat, album, song }) => {
    const a = cat.albums.get(nameOf(ALBUM, q.get("id"))) ?? fail();
    return { album: { ...album(a), song: a.tracks.map(song) } };
  },
  /** Browsing by folders, for older apps: artist, then album, then songs. */
  getMusicDirectory: ({ q, cat, album, song }) => {
    const id = q.get("id"), a = cat.artists.get(nameOf(ARTIST, id)), b = cat.albums.get(nameOf(ALBUM, id));
    if (!a && !b) fail();
    return { directory: { id, name: (a ?? b).name, child: a ? [...[...a.albums].map(album), ...a.tracks.filter((t) => !cat.albums.has(t.album)).map(song)] : b.tracks.map(song) } };
  },
  getSong: (x) => ({ song: x.song(track(x)) }),
  getArtistInfo: () => ({ artistInfo: {} }),
  getArtistInfo2: () => ({ artistInfo2: {} }),
  getTopSongs: async ({ q, env, cat, song }) => {
    const a = cat.artists.get(q.get("artist"));
    const { results } = await env.DB.prepare("SELECT key FROM plays GROUP BY key ORDER BY COUNT(*) DESC").all();
    const top = results.map((r) => cat.byKey.get(r.key)).filter((t) => t && a?.tracks.includes(t));
    return { topSongs: { song: top.slice(0, count(q, "count", 50)).map(song) } };
  },

  getAlbumList: async (x) => ({ albumList: { album: await albumList(x) } }),
  getAlbumList2: async (x) => ({ albumList2: { album: await albumList(x) } }),
  getRandomSongs: ({ q, cat, song }) => ({ randomSongs: { song: shuffle(cat.tracks).slice(0, count(q, "size", 10)).map(song) } }),
  search2: (x) => ({ searchResult2: search(x) }),
  search3: (x) => ({ searchResult3: search(x) }),

  getStarred: (x) => ({ starred: starred(x) }),
  getStarred2: (x) => ({ starred2: starred(x) }),
  star: (x) => like(x, true),
  unstar: (x) => like(x, false),
  scrobble: async (x) => {
    if (x.q.get("submission") === "false") return {}; // only says what is playing
    for (const id of x.q.getAll("id")) await x.run(plays.onRequestPost, { key: track(x, id).key });
    return {};
  },

  getPlaylists: async (x) => ({ playlists: { playlist: (await lists(x)).map((p) => listed(p)) } }),
  getPlaylist: async (x) => {
    const p = (await lists(x)).find((l) => l.id === x.q.get("id")) ?? fail();
    return { playlist: { ...listed(p), entry: p.songs.map(x.song) } };
  },
  createPlaylist: async (x) => {
    const { q } = x, tracks = q.getAll("songId").map((id) => track(x, id).key);
    let id = q.get("playlistId");
    if (id) await x.run(playlists.onRequestPatch, { name: q.get("name") ?? undefined, tracks }, { id: [id] });
    else ({ id } = await x.run(playlists.onRequestPost, { name: q.get("name"), tracks }));
    q.set("id", id);
    return METHODS.getPlaylist(x);
  },
  updatePlaylist: async (x) => {
    const { q } = x, id = q.get("playlistId");
    const p = (await lists(x)).find((l) => l.id === id) ?? fail();
    const gone = new Set(q.getAll("songIndexToRemove").map((i) => p.songs[Number(i)]?.key)); // counted without the songs from Apple Music, which stay
    const tracks = [...p.tracks.filter((key) => !gone.has(key)), ...q.getAll("songIdToAdd").map((s) => track(x, s).key)];
    await x.run(playlists.onRequestPatch, { name: q.get("name") ?? undefined, tracks, shared: q.has("public") ? q.get("public") === "true" : undefined }, { id: [id] });
    return {};
  },
  deletePlaylist: async (x) => {
    await x.run(playlists.onRequestDelete, undefined, { id: [x.q.get("id")] });
    return {};
  },

  // shortcut: always the original file, whatever format or bit rate was asked for; nothing here can convert sound
  stream: (x) => sound(x),
  download: (x) => sound(x),
  getCoverArt: ({ q, request }) => {
    const [, photo, id] = q.get("id")?.match(/^(photo-)?(.+)$/) ?? [];
    if (!isArt(id)) fail();
    const size = photo || id.startsWith("artist-") ? 400 : Number(q.get("size") ?? 512) <= 112 ? 112 : 512;
    return new Response(null, { status: 302, headers: { ...OPEN, location: new URL(`/art/${id}-${size}.jpg`, request.url).href } });
  },
  getLyricsBySongId: async (x) => {
    const t = track(x), { synced, lines } = await lyricsOf(x, t);
    return { lyricsList: { structuredLyrics: lines.length ? [{ displayArtist: t.artist, displayTitle: t.title, lang: "xxx", synced,
      line: lines.filter((l) => !l.end).map((l) => ({ start: synced ? Math.round(l.time * 1000) : undefined, value: l.text })) }] : [] } };
  },
  getLyrics: async (x) => {
    const t = x.cat.tracks.find((s) => s.title === x.q.get("title") && (!x.q.get("artist") || s.artist === x.q.get("artist")));
    if (!t) return { lyrics: {} };
    return { lyrics: { artist: t.artist, title: t.title, value: (await lyricsOf(x, t)).lines.map((l) => l.text).join("\n") } };
  },
};

function fail() {
  throw missing();
}
const track = ({ cat, q }, id = q.get("id")) => {
  const t = cat.byKey.get(nameOf(SONG, id));
  return t && !t.apple ? t : fail();
};
async function sound(x) {
  const t = track(x), res = await sendFile(x.request, x.env, t.key);
  if (!res.headers.has("content-type")) res.headers.set("content-type", x.song(t).contentType); // some files were uploaded without one
  return res;
}
const count = (q, name, usual) => Math.min(500, Math.max(0, Number(q.get(name) ?? usual) || 0));
const shuffle = (list) => list.map((x) => [Math.random(), x]).sort((a, b) => a[0] - b[0]).map(([, x]) => x);
const byName = (a, b) => a.name.localeCompare(b.name, "ja");

function indexes({ cat, artist }) {
  const groups = Map.groupBy([...cat.artists.values()].sort(byName), (a) => {
    const first = a.name.normalize("NFKC").charAt(0).toUpperCase();
    return /[\p{L}]/u.test(first) ? first : "#";
  });
  return [...groups].map(([name, artists]) => ({ name, artist: artists.map(artist) }));
}

async function albumList({ q, cat, env, user, liked, album }) {
  const all = [...cat.albums.values()];
  const played = async (order) => {
    const { results } = await env.DB.prepare(`SELECT key FROM plays WHERE user_id = ? GROUP BY key ORDER BY ${order} DESC`).bind(user.id).all();
    return [...new Set(results.map((r) => cat.albums.get(cat.byKey.get(r.key)?.album)).filter(Boolean))];
  };
  const [from, to] = [Number(q.get("fromYear")), Number(q.get("toYear"))];
  const list = await ({
    random: () => shuffle(all), newest: () => all.sort((a, b) => b.added - a.added), frequent: () => played("COUNT(*)"), recent: () => played("MAX(at)"),
    starred: () => all.filter((a) => liked.has(`album:${a.name}`)), alphabeticalByArtist: () => all.sort((a, b) => a.artist.localeCompare(b.artist, "ja") || byName(a, b)),
    byYear: () => all.filter((a) => a.year >= Math.min(from, to) && a.year <= Math.max(from, to)).sort((a, b) => (from <= to ? a.year - b.year : b.year - a.year)),
    byGenre: () => [], highest: () => [],
  }[q.get("type")] ?? (() => all.sort(byName)))();
  const offset = Number(q.get("offset")) || 0;
  return list.slice(offset, offset + count(q, "size", 10)).map(album);
}

/** An empty query lists everything, which apps use to copy the whole library. */
function search({ q, cat, artist, album, song }) {
  const words = keyOf((q.get("query") ?? "").replace(/^""$|\*$/g, "")).split(/\s+/).filter(Boolean);
  const pick = (kind, list, text, shape) => {
    const offset = Number(q.get(`${kind}Offset`)) || 0;
    return list.filter((x) => words.every((w) => keyOf(text(x)).includes(w))).slice(offset, offset + count(q, `${kind}Count`, 20)).map(shape);
  };
  return {
    artist: pick("artist", [...cat.artists.values()], (a) => a.name, artist),
    album: pick("album", [...cat.albums.values()], (a) => `${a.name} ${a.artist}`, album),
    song: pick("song", cat.tracks, (t) => `${t.title} ${t.artist} ${t.album}`, song),
  };
}

function starred({ cat, liked, artist, album, song }) {
  const of = (kind, map, shape) => [...liked.keys()].filter((l) => l.startsWith(`${kind}:`)).map((l) => map.get(l.slice(kind.length + 1))).filter((x) => x && !x.apple).map(shape);
  return { artist: of("artist", cat.artists, artist), album: of("album", cat.albums, album), song: of("track", cat.byKey, song) };
}

async function like(x, on) {
  for (const id of ["id", "albumId", "artistId"].flatMap((name) => x.q.getAll(name))) {
    const album = nameOf(ALBUM, id), artist = nameOf(ARTIST, id);
    await x.run(likes.onRequestPost, album ? { kind: "album", id: album, on } : artist ? { kind: "artist", id: artist, on } : { kind: "track", id: track(x, id).key, on });
  }
  return {};
}

async function lists({ env, user, cat }) {
  const { results } = await env.DB.prepare(
    `SELECT p.id, p.name, p.tracks, p.shared, p.created, u.name AS owner, p.user_id = ?1 AS mine FROM playlists p JOIN users u ON u.id = p.user_id
     WHERE p.user_id = ?1 OR p.shared = 1 ORDER BY p.created DESC`).bind(user.id).all();
  return results.map((p) => {
    const tracks = JSON.parse(p.tracks);
    return { ...p, tracks, songs: tracks.map((key) => cat.byKey.get(key)).filter((t) => t && !t.apple) };
  });
}
const listed = (p) => ({ id: p.id, name: p.name, owner: p.owner, public: Boolean(p.shared), readonly: !p.mine, songCount: p.songs.length, duration: seconds(p.songs),
  created: iso(p.created), changed: iso(p.created), coverArt: p.songs.find((t) => t.art)?.art });

async function lyricsOf({ env }, t) {
  const file = t.lrc && await env.MUSIC.get(t.lrc);
  return file ? parseLrc(await file.text()) : { synced: false, lines: [] };
}

// ---- Entry -------------------------------------------------------------

export async function onRequest({ request, env, params }) {
  const q = new URL(request.url).searchParams;
  if (request.method === "POST") for (const [k, v] of new URLSearchParams(await request.text())) q.append(k, v);
  const name = params.method.replace(/\.view$/, "");
  try {
    if (name === "getOpenSubsonicExtensions") { // the only one without a login
      return answer(q, { openSubsonicExtensions: ["apiKeyAuthentication", "formPost", "songLyrics"].map((n) => ({ name: n, versions: [1] })) });
    }
    const user = await member(q, env);
    if (!Object.hasOwn(METHODS, name)) throw new Problem(0, `${name}には対応していません`);
    if (["ping", "getLicense"].includes(name)) return answer(q, METHODS[name]());
    const [cat, stars] = await Promise.all([readCatalog(env), env.DB.prepare("SELECT kind, id, at FROM likes WHERE user_id = ? ORDER BY at DESC").bind(user.id).all()]);
    const liked = new Map(stars.results.map((l) => [`${l.kind}:${l.id}`, l.at]));
    const run = async (handler, payload, ids = {}) => {
      const res = await handler({ request: new Request(request.url, { method: "POST", body: JSON.stringify(payload ?? {}) }), env, params: ids, data: { user } });
      const data = await res.json();
      if (!res.ok) throw new Problem(res.status === 404 ? 70 : 0, data.error);
      return data;
    };
    const result = await METHODS[name]({ q, user, env, request, cat, liked, run, ...shapes(cat, liked) });
    if (!(result instanceof Response)) return answer(q, result);
    const open = new Response(result.body, result);
    open.headers.set("access-control-allow-origin", "*");
    return open;
  } catch (err) {
    if (!(err instanceof Problem)) console.error(err);
    return answer(q, { status: "failed", error: { code: err.code ?? 0, message: err instanceof Problem ? err.message : "うまくいきませんでした" } });
  }
}
