// Brings a member's favourites, history and taste over from Apple Music and Spotify, into the same lists as AME's own.
import { finder, readExport, splitArtists, weigh } from "./catalog.js";
import { findMusic } from "./services.js";
import { api, store } from "./store.js";
import { question, ready } from "./remote.js";
import { cat, reload } from "./views.js";

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const LIMIT = 1000; // songs that are not in the library; every member's browser loads all of their names

/** The song in Apple's catalogue, which is how AME knows songs without a file, or null. */
async function lookUp(song) {
  const text = `${song.title} ${splitArtists(song.artist)[0]}`;
  let found;
  if (ready("apple")) ({ songs: found } = await question("apple", `match:${encodeURIComponent(text)}`));
  else {
    await wait(3100); // about 20 questions a minute are allowed
    found = (await findMusic(text)).songs;
  }
  return finder(found.map((s) => ({ ...s, artists: splitArtists(s.artist) })))(song) ?? null;
}

/** Turns names into songs that AME can play: our own files first, then Apple's catalogue. Resolves to Map(name -> song). */
async function identify(list, say) {
  const own = finder(cat.tracks), known = finder([...cat.byKey.values()].filter((t) => t.apple));
  const id = (s) => `${s.artist}\0${s.title}`, out = new Map(), open = new Map();
  for (const s of list) {
    const hit = own(s) ?? known(s);
    if (hit) out.set(id(s), hit);
    else open.set(id(s), s);
  }
  let n = 0;
  for (const [key, s] of [...open].slice(0, ready("apple") ? LIMIT : 200)) {
    say(`曲を照合しています… ${++n}/${Math.min(open.size, ready("apple") ? LIMIT : 200)}`);
    const hit = await lookUp(s).catch(() => null);
    if (hit) out.set(key, hit);
  }
  return (s) => out.get(id(s));
}

/** Stores the result. Favourites that were brought over before stay out, so that a heart taken back in AME stays that way. */
async function put(source, { liked, recent, artists }, say) {
  const at = Date.now(), before = store.outside[source] ?? { recent: [], artists: [], seen: [] };
  const seen = new Set(before.seen), fresh = [...new Map(liked.map((s) => [s.key, s])).values()].filter((s) => !seen.has(s.key) && !store.liked("track", s.key));
  const songs = [...new Map([...fresh, ...(recent ?? []).map(([s]) => s)].filter((s) => s.apple && !cat.byKey.has(s.key)).map((s) => [s.key, s])).values()].slice(0, LIMIT);
  const stored = new Set(songs.map((s) => s.key)), usable = (s) => !s.apple || stored.has(s.key) || cat.byKey.has(s.key);
  const likes = fresh.filter(usable).map((s) => s.key);
  const names = ({ apple, title, artist, album, duration, art }) => ({ apple, title, artist, album, duration, art });
  const parts = Math.max(1, Math.ceil(Math.max(songs.length, likes.length) / 200));
  for (let i = 0; i < parts; i++) {
    say(`保存しています… ${i + 1}/${parts}`);
    const cut = (list) => list.slice(i * 200, (i + 1) * 200);
    await api("outside", "PUT", { source, at, skip: i * 200, songs: cut(songs).map(names), likes: cut(likes),
      ...(i === parts - 1 && { profile: {
        recent: recent ? recent.filter(([s]) => usable(s)).slice(0, 1000).map(([s, time]) => [s.key, time]) : before.recent,
        artists: artists ?? before.artists, seen: [...new Set([...before.seen, ...liked.map((s) => s.key)])].slice(-5000) } }) });
  }
  await store.load();
  await reload();
  return likes.length;
}

const track = (s) => ({ ...s, key: `apple:${s.apple}`, artists: splitArtists(s.artist) });

/** Favourites, the songs heard last and the artists heard most, from Apple Music's page. */
export async function fromApple(say) {
  const all = async (kind, max) => {
    const songs = [];
    for (let offset = 0, more = true; more && offset < max;) {
      const page = await question("apple", `${kind}:${offset}`);
      songs.push(...page.songs);
      offset += kind === "recent" ? 30 : 100;
      more = page.more;
      say(`${kind === "recent" ? "履歴" : "お気に入り"}を読んでいます… ${songs.length}曲`);
    }
    return songs;
  };
  const liked = await all("favourites", 2000), recent = await all("recent", 60);
  const often = (await question("apple", "often").catch(() => ({ artists: [] }))).artists;
  const own = finder(cat.tracks), ours = (s) => own(s) ?? track(s);
  return put("apple", { liked: liked.map(ours), recent: recent.map((s) => [ours(s), null]),
    artists: weigh([...liked, ...recent].map((s) => s.artist).concat(often, often, often)) }, say); // Apple's own "heavy rotation" counts more
}

/** The favourites from Spotify's page. It shows no history; that comes from the files. */
export async function fromSpotify(say) {
  const names = [];
  let total = 0;
  for (let offset = 0, more = true; more; offset += 200) {
    say(`お気に入りを読んでいます… ${names.length}曲`);
    const page = await question("spotify", `liked:${offset}`, 120);
    names.push(...page.songs);
    ({ more, total } = page);
  }
  if (!names.length) throw new Error("Spotifyの「お気に入りの曲」が見つかりませんでした。Spotifyのタブを画面に表示したまま、もう一度押してください");
  const hit = await identify(names, say), before = store.outside.spotify;
  const liked = await put("spotify", { liked: names.map(hit).filter(Boolean), artists: before?.recent.length ? undefined : weigh(names.map((s) => s.artist)) }, say);
  return { liked, missed: names.filter((s) => !hit(s)).length, unread: Math.max(0, total - names.length) };
}

export async function fromFiles(files, say) {
  const { plays, liked } = readExport(await Promise.all([...files].map(async (f) => JSON.parse(await f.text()))));
  if (!plays.length && !liked.length) throw new Error("Spotifyの履歴のファイルではないようです。StreamingHistory や YourLibrary という名前の .json を選んでください");
  const lately = plays.slice(0, 1000), hit = await identify([...liked, ...lately], say);
  const added = await put("spotify", { liked: liked.map(hit).filter(Boolean), recent: plays.length ? lately.flatMap((p) => (hit(p) ? [[hit(p), p.at]] : [])) : undefined,
    artists: plays.length ? weigh(plays.map((p) => p.artist)) : undefined }, say);
  return { liked: added, missed: new Set([...liked, ...lately].filter((s) => !hit(s)).map((s) => `${s.artist}\0${s.title}`)).size };
}

/** Once a day, and only after the member brought it over the first time. */
let tried = false;
addEventListener("ame-web", () => {
  if (tried || !ready("apple") || !store.outside.apple || Date.now() - store.outside.apple.at < 864e5) return;
  tried = true;
  fromApple(() => {}).catch(console.warn); // tomorrow again
});
