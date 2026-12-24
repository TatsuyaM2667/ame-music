import { $, cover, h, icon, toast } from "./dom.js";
import { buildCatalog, station, tally, unowned } from "./catalog.js";
import { lookUp } from "./wiki.js";
import { watch } from "./mv.js";
import { bridge, player, save, saved } from "./player.js";
import { control, findOnSpotify, others } from "./remote.js";
import { SERVICES, findSongs, matchSpotify } from "./services.js";
import { api, attempt, goToGithub, store } from "./store.js";
import { fmtTime, search as match } from "./wasm.js";

export let cat;
let files; // library.json

store.addEventListener("kept", ({ song }) => cat.byKey.set(song.key, song));
const artistsOf = (t) => t.artists.filter((a) => cat.artists.has(a)); // Spotify's songs bring artists without a page here

/** Reads the library once and the administrators' edits every time. */
export async function loadCatalog() {
  const [lib, edits] = await Promise.all([files ?? api("library"), api("edits")]);
  files = lib;
  cat = buildCatalog(lib, edits);
}

/** After administrators changed something: names, songs and the page on screen. */
export async function reload() {
  await loadCatalog();
  for (let i = player.queue.length - 1; i > player.pos; i--) if (player.queue[i].removed) player.removeAt(i);
  if (player.current) player.emit("track"); // the bar and the sheet show the new names
  dispatchEvent(new Event("hashchange"));
}

/** Takes songs out of the library for everybody. Resolves to whether that happened. */
export async function removeTracks(tracks, what) {
  if (!await ask(`${what}を削除しますか？全員の画面から消えます。管理画面の「削除した曲」から元に戻せます。`, "削除")) return false;
  await api("admin/tracks", "PATCH", { edits: tracks.map((t) => ({ key: t.key, patch: { removed: true } })) });
  await reload();
  toast("削除しました");
  return true;
}

export const link = (...parts) => `#/${parts.map(encodeURIComponent).join("/")}`;
const byKeys = (keys) => keys.map((k) => cat.byKey.get(k)).filter(Boolean); // files may have been removed since

// ---- Shared pieces -----------------------------------------------------

export function button(label, name, onclick, props) {
  return h("button.btn", { onclick, ...props }, name && icon(name), label);
}

function iconButton(label, name, onclick) {
  return h("button.round", { onclick, title: label, "aria-label": label }, icon(name));
}

function likeButton(kind, id, song) {
  const el = iconButton("お気に入り", "heart", () => attempt(() => store.toggleLike(kind, id, song)));
  el.setAttribute("data-like", `${kind}:${id}`);
  el.setAttribute("aria-pressed", store.liked(kind, id));
  return el;
}

function artistLinks(track) {
  // Keeps the original separators ("A feat. B") and links only the names.
  const out = [];
  let rest = track.artist;
  for (const name of track.artists) {
    const at = rest.indexOf(name);
    out.push(rest.slice(0, at), cat.artists.has(name) ? h("a", { href: link("artist", name) }, name) : name);
    rest = rest.slice(at + name.length);
  }
  return rest && !track.artists.some((a) => rest.includes(a)) ? [...out, rest] : out;
}

/** Track table. Clicking a row plays the whole list from there. `lead` is what starts a row: cover, number or both. */
function trackList(tracks, { play = (t) => player.play(tracks, t), note, menu, lead = "cover" } = {}) {
  return h(`ol.tracks.${lead}`, null, tracks.map((t, i) => h("li.row", { "data-key": t.key },
    h("button.hit", { onclick: () => play(t, i), "aria-label": `${t.title}（${t.artist}）を再生` },
      lead !== "cover" && h("span.no", null, String(i + 1)), lead !== "number" && cover(t.art, t.title)),
    h("span.txt", null, h("span.name", null, t.title), h("span.sub", null, artistLinks(t),
      t.mv && h("button.mv", { onclick: () => watch(t), "aria-label": `${t.title}のMVを見る` }, "MV"))),
    note
      ? h("span.note", null, note(t, i))
      : t.spotify ? h("span.note", null, "Spotify") : h("a.note", { href: cat.albums.has(t.album) ? link("album", t.album) : null }, cat.albums.has(t.album) ? t.album : ""),
    t.key ? likeButton("track", t.key, t) : h("span"),
    h("span.time", null, fmtTime(t.duration)),
    iconButton("その他", "more", (e) => openMenu(e.currentTarget, t, menu?.(t, i))),
  )));
}

const albumCard = (a) => h("a.card", { href: link("album", a.name) }, cover(a.art, a.name, 512, "art"), h("b", null, a.name), h("small", null, a.artist));
const artistCard = (a) => h("a.card", { href: link("artist", a.name) }, cover(a.image ?? a.art, a.name, a.image ? 400 : 512, "art"), h("b", null, a.name));
const playlistCard = (p) => {
  const first = byKeys(p.tracks).find((t) => t.art);
  return h("a.card", { href: link("playlist", p.id) }, cover(first?.art, p.name, 512, "art"), h("b", null, p.name),
    h("small", null, p.mine ? `${p.tracks.length}曲` : `${p.owner}さん、${p.tracks.length}曲`));
};

const mvCard = (t, list) => h("button.card.wide", { onclick: () => watch(t, list), "aria-label": `${t.title}（${t.artist}）のMVを見る` },
  cover(t.poster ?? t.art, t.title, t.poster ? 480 : 512, "art"), h("b", null, t.title), h("small", null, t.artist));

const shelf = (cards) => h("div.shelf", null, cards);
const grid = (cards, kind = "") => h("div.grid", { className: `grid ${kind}` }, cards);
const section = (title, content, href) => h("section", null,
  h("div.head", null, h("h2", null, title), href && h("a", { href }, "すべて見る")), content);
export const empty = (text, ...actions) => h("div.empty", null, h("p", null, text), actions);
export const tabs = (items, current) => h("nav.tabs", null, items.map(([label, href]) =>
  h("a", { href, "aria-current": href === current ? "page" : null }, label)));

function totalTime(tracks) {
  const min = Math.round(tracks.reduce((sum, t) => sum + t.duration, 0) / 60);
  return min < 60 ? `${min}分` : `${Math.floor(min / 60)}時間${min % 60}分`;
}

function pageHead({ art, size, title, sub, tracks, actions = [] }) {
  return h("header.lead", null, cover(art, title, size, "art"),
    h("div", null, h("h1", null, title), h("p.sub", null, sub),
      h("div.actions", null,
        tracks.length > 0 && button("再生", "play", () => player.play(tracks), { className: "btn main" }),
        tracks.length > 1 && button("シャッフル", "shuffle", () => player.playShuffled(tracks)),
        actions)));
}

// ---- Menus and dialogs -------------------------------------------------

function openMenu(anchor, track, extra = []) {
  const menu = $("menu");
  const item = (label, run) => h("button", { onclick: () => { menu.hidePopover(); run(); } }, label);
  const mine = store.playlists.filter((p) => p.mine);
  const outsider = track.spotify || !track.key; // a song from Spotify, or one that was not found there
  const queued = track.key && (bridge || !track.spotify);
  const near = artistsOf(track);
  menu.replaceChildren(...[
    queued && item("次に再生", () => { player.enqueue([track], true); toast("次に再生します"); }),
    near.length > 0 && item("この曲からステーション", () => tune(track.title, near.map((a) => [a, 1]), cat.tracks, queued && track)),
    track.key && item(store.liked("track", track.key) ? "お気に入りから外す" : "お気に入りに追加", () => attempt(() => store.toggleLike("track", track.key, track))),
    queued && item("再生待ちの最後に追加", () => { player.enqueue([track], false); toast("再生待ちに追加しました"); }),
    ...extra.map(([label, run]) => item(label, run)),
    store.admin && !outsider && item("曲の情報を編集", () => (location.hash = link("admin", "track", track.key))),
    store.admin && !outsider && item("曲を削除", () => attempt(() => removeTracks([track], `「${track.title}」`))),
    ...(outsider ? Object.entries(SERVICES).map(([name, url]) => item(`${name}で開く`, () => open(url(track), "_blank", "noreferrer"))) : []),
    track.key && h("hr"),
    ...(track.key ? mine : []).map((p) => item(`「${p.name}」に追加`, () => attempt(async () => {
      if (p.tracks.includes(track.key)) return toast(`「${p.name}」にはもう入っています`);
      await store.keep(track);
      await store.editPlaylist(p.id, { tracks: [...p.tracks, track.key] });
      toast(`「${p.name}」に追加しました`);
    }))),
    track.key && item("新しいプレイリストに追加", () => attempt(async () => { await store.keep(track); newPlaylist([track.key]); })),
  ].filter(Boolean));
  menu.showPopover();
  const at = anchor.getBoundingClientRect();
  const { offsetWidth: w, offsetHeight: ht } = menu;
  menu.style.left = `${Math.max(8, Math.min(at.right - w, innerWidth - w - 8))}px`;
  menu.style.top = `${at.bottom + ht + 8 > innerHeight ? Math.max(8, at.top - ht - 4) : at.bottom + 4}px`;
}

/** Asks for one line of text, or just for confirmation without `value`. Resolves to null when cancelled. */
export function ask(title, action, value) {
  const input = value !== undefined && h("input", { value, maxLength: 80, required: true, "aria-label": title });
  const dialog = $("dialog");
  dialog.returnValue = "";
  dialog.replaceChildren(h("form", { method: "dialog" }, h("h2", null, title), input,
    h("div.actions", null,
      h("button.btn", { type: "button", onclick: () => dialog.close() }, "キャンセル"),
      h("button.btn.main", { value: "ok" }, action))));
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.onclose = () => resolve(dialog.returnValue === "ok" ? (input ? input.value.trim() || null : true) : null);
  });
}

export async function newPlaylist(tracks = []) {
  const name = await ask("プレイリストの名前", "作成", "");
  if (name) attempt(async () => {
    location.hash = link("playlist", await store.createPlaylist(name, tracks));
  });
}

// ---- Stations and months -----------------------------------------------

/** Starts a station around some artists, given as [name, 0..1]. */
function tune(name, taste, tracks = cat.tracks, first) {
  const list = station(tracks.filter((t) => t !== first), new Map(taste));
  player.playInOrder(first ? [first, ...list] : list);
  toast(`「${name}」のステーションを再生します`);
}

// Covers with a paper strip, like the CDs the app is named after. The strip says what it is.
const strip = (label, art, size, name) => h("span.stripped", null, h("span.strip", { ariaHidden: "true" }, label), cover(art, name, size, "art"));

/** `counts`: the member's plays per track, all time. */
function stations(counts) {
  const top = tally(counts, cat.byKey, artistsOf);
  const taste = top.map(({ name, n }) => [name, n / top[0].n]);
  const heard = new Set(counts.map((c) => c.key));
  const fresh = cat.tracks.filter((t) => !heard.has(t.key));
  const favourite = byKeys(counts.map((c) => c.key)).find((t) => t.art);
  const bySongs = [...cat.artists.values()].sort((a, b) => b.tracks.length - a.tracks.length).map((a) => a.name);
  const artists = [...new Set([...top.map((t) => t.name), ...bySongs])].map((n) => cat.artists.get(n)).filter((a) => a.image && a.tracks.length > 1).slice(0, 10);
  const card = (name, sub, art, size, run) => h("button.card", { onclick: run, "aria-label": `${name}のステーションを再生` },
    strip("ステーション", art, size, name), h("b", null, name), h("small", null, sub));
  return [
    taste.length > 0 && card("あなた向け", "よく聴くアーティストを中心に", favourite?.art, 512, () => tune("あなた向け", taste)),
    fresh.length > 0 && heard.size > 0 && card("まだ聴いていない曲", `${fresh.length}曲から好みに近い順に`, fresh.find((t) => t.art)?.art, 512, () => tune("まだ聴いていない曲", taste, fresh)),
    ...artists.map((a) => card(a.name, "と近いアーティスト", a.image, 400, () => tune(a.name, [[a.name, 1]]))),
  ];
}

const monthOf = (at) => new Date(at + 9 * 36e5).toISOString().slice(0, 7); // in Japan, as functions/api/months.js counts
const monthName = (month) => `${Number(month.slice(0, 4))}年${Number(month.slice(5))}月`;

/** Newest first: what the member played most in each month, and what was added to the library. */
async function monthly() {
  const months = new Map();
  const at = (m) => months.get(m) ?? months.set(m, { month: m, plays: new Map(), top: [], added: [] }).get(m);
  for (const { month, key, n } of await api("months")) {
    const track = cat.byKey.get(key);
    if (!track) continue;
    at(month).top.push(track);
    at(month).plays.set(key, n);
  }
  for (const t of [...cat.tracks].sort(newest)) at(monthOf(t.added)).added.push(t);
  return [...months.values()].sort((a, b) => b.month.localeCompare(a.month));
}

const monthCard = ({ month, top, added }) => {
  const list = top.length ? top : added;
  return h("a.card", { href: link("months", month) },
    strip([h("span.upright", null, String(Number(month.slice(5)))), "月"], list.find((t) => t.art)?.art, 512, monthName(month)),
    h("b", null, monthName(month)), h("small", null, top.length ? `よく聴いた${top.length}曲` : `追加した${added.length}曲`));
};

async function months(id) {
  const all = await monthly();
  if (!id) return [h("h1", null, "月ごとのプレイリスト"), grid(all.map(monthCard))];
  const m = all.find((x) => x.month === id);
  if (!m) return null;
  const { top, added, plays } = m;
  const main = top.length ? top : added;
  return [
    pageHead({ art: main.find((t) => t.art)?.art, size: 512, title: monthName(id), tracks: main,
      sub: [top.length ? "この月によく聴いた曲" : "この月に追加した曲", h("br"), `${main.length}曲、${totalTime(main)}`],
      actions: [button("プレイリストに保存", "plus", () => attempt(async () => {
        location.hash = link("playlist", await store.createPlaylist(`${monthName(id)}${top.length ? "によく聴いた曲" : "に追加した曲"}`, main.map((t) => t.key)));
        toast("保存しました");
      }))] }),
    trackList(main, top.length ? { lead: "both", note: (t) => `${plays.get(t.key)}回` } : {}),
    top.length > 0 && added.length > 0 && section("この月に追加した曲", trackList(added)),
  ];
}

// ---- Views -------------------------------------------------------------

const newest = (a, b) => b.added - a.added;

async function home() {
  const [mine, week, always, byMonth] = await Promise.all([api("plays"), api("ranking?who=all&days=7"), api("ranking"), monthly()]);
  const recent = byKeys([...new Set(mine.map((p) => p.key))]).slice(0, 6);
  const hot = byKeys(week.tracks.map((t) => t.key)).slice(0, 6);
  const plays = new Map(week.tracks.map((t) => [t.key, t.n]));
  const fresh = [...cat.albums.values()].sort(newest).slice(0, 9);
  const videos = cat.tracks.filter((t) => t.mv).sort(newest);
  const names = [...cat.artists.values()].filter((a) => a.tracks.length > 1).sort((a, b) => b.tracks.length - a.tracks.length);
  return [
    h("div.head", null, h("h1", null, "新着アルバム"),
      h("div.actions", null, button("全曲シャッフル", "shuffle", () => player.playShuffled(cat.tracks)),
        h("a.round.phone", { href: "#/account", "aria-label": "アカウント" }, icon("user")))),
    h("div.wall", null, fresh.map((a) => h("a", { href: link("album", a.name), "aria-label": `${a.name}（${a.artist}）` },
      cover(a.art, a.name, 512, "art"), h("span", { ariaHidden: "true" }, a.name)))),
    elsewhere,
    h("div.cols", null,
      hot.length > 0 && section("今週よく聴かれている曲", trackList(hot, { lead: "both", note: (t) => `${plays.get(t.key)}回` }), "#/ranking/tracks/7/all"),
      recent.length > 0 && section("最近聴いた曲", trackList(recent, { note: () => "" }), "#/history/me")),
    section("ステーション", shelf(stations(always.tracks).filter(Boolean))),
    byMonth.length > 0 && section("月ごとのプレイリスト", shelf(byMonth.slice(0, 12).map(monthCard)), "#/months"),
    videos.length > 0 && section("MV", shelf(videos.slice(0, 12).map((t) => mvCard(t, videos))), "#/mv"),
    store.playlists.length > 0 && section("プレイリスト", shelf(store.playlists.map(playlistCard)), "#/library/playlists"),
    // Set like a festival bill: the more songs here, the bigger the name.
    section("アーティスト", h("p.bill", null, names.flatMap((a) => {
      const el = h("a", { href: link("artist", a.name) }, a.name);
      el.style.setProperty("--n", Math.min(a.tracks.length, 40));
      return [el, " "];
    })), "#/library/artists"),
  ];
}

function mv() {
  const videos = cat.tracks.filter((t) => t.mv).sort(newest);
  return [h("h1", null, "MV"), grid(videos.map((t) => mvCard(t, videos)), "wide")];
}

// Songs outside the library. In the desktop app they continue our own list of songs, and Spotify plays them for us as
// part of our queue. In a browser they are a section of links to the service the user picked.
let service = saved("service", "Spotify");
let asked = ""; // the text the list on screen belongs to
const outside = h(bridge ? "div" : "section", { hidden: true });
const jump = button("ほかのサービスの曲へ", null, () => outside.scrollIntoView(), { hidden: true, className: "btn jump" }); // our own matches can fill many screens
let own = []; // the songs of our own above them
let songs = [];
let matching = Promise.resolve(); // done when the songs know their Spotify ids
let matched = false;

const playFound = (track) => player.play([...own, ...songs.filter((s) => s.spotify)], track);

async function playOutside(song) {
  if (!matched) toast("Spotifyで曲を探しています");
  await matching;
  if (!song.spotify && (song.spotify = await findOnSpotify(song) ?? undefined)) song.key = `spotify:${song.spotify}`;
  if (song.spotify) return playFound(song);
  toast("自動で再生できない曲なので、Spotifyの検索を開きます");
  location.href = SERVICES.Spotify(song); // native/main.zig hands it to the browser
}

function showOutside(message) {
  if (bridge) {
    outside.replaceChildren(message ? h("p.hint", null, message)
      : trackList(songs, { play: playOutside, note: (s) => (matched && !s.spotify ? "Spotifyで探す" : "Spotify") }));
    return markPlaying();
  }
  const pick = h("select", { "aria-label": "開くサービス", onchange: (e) => { save("service", service = e.target.value); showOutside(); } },
    Object.keys(SERVICES).map((name) => h("option", { value: name, selected: name === service }, `${name}で開く`)));
  outside.replaceChildren(h("div.head", null, h("h2", null, "ほかのサービス"), pick),
    message ? h("p.hint", null, message) : h("ol.tracks.outside", null, songs.map((s) => h("li.row", null,
      h("a.hit", { href: SERVICES[service](s), target: "_blank", rel: "noreferrer", "aria-label": `${s.title}（${s.artist}）を${service}で開く` }, cover(s.art, s.title)),
      h("span.txt", null, h("span.name", null, s.title), h("span.sub", null, s.artist)),
      h("span.note", null, s.album), h("span.time", null, fmtTime(s.duration))))));
}

let typing = 0;
function lookOutside(text) {
  clearTimeout(typing);
  outside.hidden = text.length < 2;
  jump.hidden = outside.hidden || Boolean(bridge);
  if (outside.hidden || text === asked) return;
  if (bridge) {
    asked = "";
    songs = [];
    outside.replaceChildren(h("p.hint", null, "Spotifyの曲を探しています…"));
  }
  typing = setTimeout(async () => { // Apple allows about 20 searches a minute
    asked = text;
    const found = await findSongs(text).catch(() => null);
    if (asked !== text) return;
    songs = bridge ? unowned(found ?? [], cat.tracks) : found ?? [];
    matched = false;
    const mine = songs;
    matching = matchSpotify(mine).catch(() => {}).then(() => { // unmatched songs still open a search
      if (songs !== mine) return;
      matched = true;
      if (mine.length) showOutside();
    });
    showOutside(!found ? "検索できませんでした。少し待ってからやり直してください。" : !songs.length && (bridge ? "Spotifyの曲は見つかりませんでした。" : "見つかりませんでした。"));
    if (!found) asked = "";
  }, 600);
}

// Songs in other apps on this PC. One element for good, because it changes while the home page is open.
const elsewhere = h("section", { hidden: true });
player.addEventListener("others", () => {
  elsewhere.hidden = !others.length;
  elsewhere.replaceChildren(h("div.head", null, h("h2", null, "ほかのアプリの曲")), h("ol.tracks.outside", null, others.map((t) => h("li.row", null,
    h("button.hit", { onclick: () => control(t), "aria-label": `${t.app}の「${t.title}」を${t.playing ? "一時停止" : "再生"}` }, cover(t.art, t.title)),
    h("span.txt", null, h("span.name", null, t.title), h("span.sub", null, t.artist)),
    h("span.note", null, t.app), h("span.time", null, t.playing ? "再生中" : "停止中")))));
});

let query = "";
function search() {
  const results = h("div");
  const input = h("input.query", { type: "search", value: query, placeholder: "曲、アーティスト、アルバム", "aria-label": "検索" });
  const update = () => {
    query = input.value;
    lookOutside(query.trim());
    if (!query.trim()) return results.replaceChildren(section("アーティストから探す", grid([...cat.artists.values()].filter((a) => a.image).map(artistCard))));
    const artists = match([...cat.artists.values()], (a) => a.name, query).slice(0, 12);
    const albums = match([...cat.albums.values()], (a) => `${a.name} ${a.artist}`, query).slice(0, 16);
    const tracks = match(cat.tracks, (t) => `${t.title} ${t.artist} ${t.album}`, query);
    const few = 20; // enough to see that it is ours, and short enough to reach Spotify's songs
    own = bridge ? tracks.slice(0, few) : tracks;
    const list = h("div", null, trackList(own, { play: bridge ? playFound : undefined }));
    const rest = own.length < tracks.length && button(`自分の曲をすべて表示（${tracks.length}）`, null, () => {
      own = tracks;
      list.replaceChildren(trackList(own, { play: playFound }));
      rest.remove();
      markPlaying();
    });
    const either = tracks.length > 0 || (bridge && !outside.hidden);
    results.replaceChildren(...[
      artists.length > 0 && section("アーティスト", shelf(artists.map(artistCard))),
      albums.length > 0 && section("アルバム", shelf(albums.map(albumCard))),
      either && section(bridge ? "曲" : `曲（${tracks.length}）`, h("div", null, list, rest, bridge && outside)),
      !artists.length && !either && empty(`「${query}」に合うものはありません。別の言葉で試してください。`),
    ].filter(Boolean));
    markPlaying();
  };
  input.oninput = update;
  update();
  queueMicrotask(() => matchMedia("(pointer: fine)").matches && input.focus());
  return bridge ? [input, results] : [input, jump, results, outside];
}

const SORTS = {
  added: ["追加が新しい順", (a, b) => b.added - a.added],
  title: ["曲名順", (a, b) => a.title.localeCompare(b.title, "ja")],
  artist: ["アーティスト順", (a, b) => a.artist.localeCompare(b.artist, "ja") || a.album.localeCompare(b.album, "ja")],
};
let sort = "added";

function library(tab = "tracks") {
  const nav = tabs([["曲", "#/library/tracks"], ["アルバム", "#/library/albums"], ["アーティスト", "#/library/artists"],
    ["プレイリスト", "#/library/playlists"], ["お気に入り", "#/library/liked"]], `#/library/${tab}`);
  const name = (a, b) => a.name.localeCompare(b.name, "ja");
  const content = {
    tracks() {
      const box = h("div");
      const fill = () => {
        const list = [...cat.tracks].sort(SORTS[sort][1]);
        box.replaceChildren(h("div.bar", null,
          button("再生", "play", () => player.play(list), { className: "btn main" }),
          button("シャッフル", "shuffle", () => player.playShuffled(list)),
          h("select", { "aria-label": "並び順", onchange: (e) => { sort = e.target.value; fill(); } },
            Object.entries(SORTS).map(([k, [label]]) => h("option", { value: k, selected: k === sort }, label)))),
        trackList(list));
        markPlaying();
      };
      fill();
      return box;
    },
    albums: () => grid([...cat.albums.values()].sort(name).map(albumCard)),
    artists: () => grid([...cat.artists.values()].sort(name).map(artistCard)),
    playlists: () => h("div", null, h("div.bar", null, button("新しいプレイリスト", "plus", () => newPlaylist(), { className: "btn main" })),
      store.playlists.length ? grid(store.playlists.map(playlistCard)) : empty("プレイリストはまだありません。曲の「…」からも作れます。")),
    liked() {
      const tracks = byKeys(store.likedIds("track"));
      const albums = store.likedIds("album").map((a) => cat.albums.get(a)).filter(Boolean);
      const artists = store.likedIds("artist").map((a) => cat.artists.get(a)).filter(Boolean);
      if (!tracks.length && !albums.length && !artists.length) return empty("ハートを押した曲、アルバム、アーティストがここに並びます。");
      return h("div", null,
        artists.length > 0 && section("アーティスト", shelf(artists.map(artistCard))),
        albums.length > 0 && section("アルバム", shelf(albums.map(albumCard))),
        tracks.length > 0 && section("曲", h("div", null, h("div.bar", null,
          button("再生", "play", () => player.play(tracks), { className: "btn main" }),
          button("シャッフル", "shuffle", () => player.playShuffled(tracks))), trackList(tracks))));
    },
  }[tab];
  return content ? [h("div.library", null, h("h1", null, "ライブラリ"), nav, content())] : null;
}

function album(name) {
  const a = cat.albums.get(name);
  if (!a) return null;
  const more = [...new Set(a.tracks[0].artists.flatMap((n) => [...cat.artists.get(n).albums]))].filter((x) => x !== a);
  return [
    pageHead({ art: a.art, size: 512, title: a.name, tracks: a.tracks, actions: [likeButton("album", a.name), editLink("album", a.name)],
      sub: [cat.artists.has(a.artist) ? h("a", { href: link("artist", a.artist) }, a.artist) : a.artist, h("br"), `${a.year ? `${a.year}年、` : ""}${a.tracks.length}曲、${totalTime(a.tracks)}`] }),
    trackList(a.tracks, { lead: "number", note: () => "" }),
    more.length > 0 && section("同じアーティストのアルバム", shelf(more.map(albumCard))),
  ];
}

const editLink = (kind, id) => store.admin && h("a.btn", { href: link("admin", kind, id) }, "編集");

/** Profile section: Wikipedia's text with the administrators' changes on top. Fills in once Wikipedia answers. */
function about({ name, edit }) {
  const el = h("section", { hidden: true });
  lookUp(name).catch(() => null).then((found) => { // the page is complete without Wikipedia
    const { bio, since, origin, genres, site, source } = { ...found, ...edit };
    const facts = [["活動開始", since], ["出身", origin], ["ジャンル", genres],
      ["公式サイト", site && h("a", { href: site, target: "_blank", rel: "noopener" }, new URL(site).hostname.replace(/^www\./, ""))]].filter(([, v]) => v);
    if (!bio && !facts.length) return;
    const text = bio && h("p.bio", null, bio);
    const more = button("続きを読む", null, () => {
      text.classList.add("open");
      more.remove();
    });
    el.append(h("div.head", null, h("h2", null, "アーティスト紹介")), h("div.about", null,
      text && h("div", null, text, more,
        edit.bio === undefined && h("p.hint", null, "出典: ", h("a", { href: source, target: "_blank", rel: "noopener" }, "Wikipedia"), "（CC BY-SA 4.0）")),
      facts.length > 0 && h("dl", null, facts.map(([k, v]) => h("div", null, h("dt", null, k), h("dd", null, v))))));
    el.hidden = false;
    if (text && text.scrollHeight <= text.clientHeight + 2) more.remove();
  });
  return el;
}

async function artist(name) {
  const a = cat.artists.get(name);
  if (!a) return null;
  const { tracks: counts } = await api("ranking?who=all");
  const plays = new Map(counts.map((c) => [c.key, c.n]));
  const top = a.tracks.filter((t) => plays.has(t.key)).sort((x, y) => plays.get(y.key) - plays.get(x.key)).slice(0, 5);
  return [
    pageHead({ art: a.image ?? a.art, size: a.image ? 400 : 512, title: a.name, tracks: a.tracks,
      actions: [button("ステーション", null, () => tune(a.name, [[a.name, 1]])), likeButton("artist", a.name), editLink("artist", a.name)], sub: `${a.tracks.length}曲、アルバム${a.albums.size}枚` }),
    top.length > 0 && section("よく聴かれている曲", trackList(top, { note: (t) => `${plays.get(t.key)}回` })),
    a.albums.size > 0 && section("アルバム", shelf([...a.albums].sort((x, y) => (y.year ?? 0) - (x.year ?? 0) || y.added - x.added).map(albumCard))),
    about(a),
    section("すべての曲", trackList(a.tracks)),
  ];
}

function playlist(id) {
  const p = store.playlist(id);
  if (!p) return null;
  const tracks = byKeys(p.tracks);
  const edit = (patch, done) => attempt(async () => { await store.editPlaylist(id, patch); if (done) toast(done); });
  const move = (i, by) => () => {
    const keys = tracks.map((t) => t.key);
    keys.splice(i + by, 0, ...keys.splice(i, 1));
    edit({ tracks: keys });
  };
  return [
    pageHead({
      art: tracks.find((t) => t.art)?.art, size: 512, title: p.name, tracks,
      sub: [p.mine ? (p.shared ? "みんなに公開中" : "自分だけに表示") : `${p.owner}さんのプレイリスト`, h("br"), `${tracks.length}曲、${totalTime(tracks)}`],
      actions: p.mine ? [
        button(p.shared ? "非公開にする" : "みんなに公開", null, () => edit({ shared: !p.shared }, p.shared ? "非公開にしました" : "公開しました")),
        button("名前を変更", null, async () => { const name = await ask("プレイリストの名前", "変更", p.name); if (name) edit({ name }); }),
        button("削除", null, async () => {
          if (await ask(`「${p.name}」を削除しますか？元に戻せません。`, "削除")) attempt(async () => {
            await store.deletePlaylist(id);
            toast("削除しました");
            location.replace("#/library/playlists");
          });
        }),
      ] : [],
    }),
    tracks.length ? trackList(tracks, { menu: (t, i) => p.mine ? [
      i > 0 && ["上へ移動", move(i, -1)],
      i < tracks.length - 1 && ["下へ移動", move(i, 1)],
      ["このプレイリストから外す", () => edit({ tracks: p.tracks.filter((k) => k !== t.key) }, "外しました")],
    ].filter(Boolean) : [] }) : empty("まだ曲がありません。曲の「…」から追加できます。", h("a.btn.main", { href: "#/library/tracks" }, "曲を探す")),
  ];
}

async function ranking(type = "tracks", days = "7", who = "all") {
  const at = (t, d, w) => `#/ranking/${t}/${d}/${w}`;
  const here = at(type, days, who);
  const data = await api(`ranking?who=${who}&days=${days}`);
  const rows = {
    tracks: () => data.tracks.filter((c) => cat.byKey.has(c.key)).slice(0, 100).map(({ key, n }) => {
      const t = cat.byKey.get(key);
      return { n, art: t.art, size: 112, name: t.title, sub: t.artist, key, onclick: (list) => player.play(list, t) };
    }),
    artists: () => tally(data.tracks, cat.byKey, artistsOf).slice(0, 100).map(({ name, n }) => {
      const a = cat.artists.get(name);
      return { n, art: a.image ?? a.art, size: a.image ? 400 : 112, name, href: link("artist", name) };
    }),
    albums: () => tally(data.tracks, cat.byKey, (t) => (cat.albums.has(t.album) ? [t.album] : [])).slice(0, 100).map(({ name, n }) => {
      const a = cat.albums.get(name);
      return { n, art: a.art, size: 112, name, sub: a.artist, href: link("album", name) };
    }),
    listeners: () => data.listeners.map(({ name, n }) => ({ n, name })),
  }[type]?.();
  if (!rows) return null;
  const list = type === "tracks" ? rows.map((r) => cat.byKey.get(r.key)) : [];
  return [
    h("h1", null, "ランキング"),
    tabs([["曲", at("tracks", days, who)], ["アーティスト", at("artists", days, who)], ["アルバム", at("albums", days, who)], ["リスナー", at("listeners", days, "all")]], here),
    h("div.bar", null,
      tabs([["7日間", at(type, 7, who)], ["30日間", at(type, 30, who)], ["全期間", at(type, 0, who)]], here),
      type !== "listeners" && tabs([["みんな", at(type, days, "all")], ["自分", at(type, days, "me")]], here)),
    rows.length ? h("ol.chart", null, rows.map((r, i) => {
      const inner = [h("span.rank", null, String(i + 1)), cover(r.art, r.name, r.size),
        h("span.txt", null, h("span.name", null, r.name), r.sub && h("span.sub", null, r.sub)),
        h("span.count", null, `${r.n}回`)];
      return h("li", { "data-key": r.key },
        r.href ? h("a", { href: r.href }, inner) : r.onclick ? h("button", { onclick: () => r.onclick(list) }, inner) : h("div", null, inner));
    })) : empty("この期間の再生はまだありません。30秒以上聴いた曲が数えられます。"),
  ];
}

const relative = new Intl.RelativeTimeFormat("ja", { numeric: "auto" });
function ago(at) {
  const min = (at - Date.now()) / 60e3;
  if (min > -1) return "たった今";
  if (min > -60) return relative.format(Math.round(min), "minute");
  if (min > -1440) return relative.format(Math.round(min / 60), "hour");
  if (min > -10080) return relative.format(Math.round(min / 1440), "day");
  return new Date(at).toLocaleDateString("ja");
}

async function history(who = "me") {
  const list = h("div");
  const shown = [];
  const more = async (before) => {
    const page = await api(`plays?who=${who}${before ? `&before=${before}` : ""}`);
    shown.push(...page.filter((p) => cat.byKey.has(p.key)));
    list.replaceChildren(
      shown.length ? trackList(shown.map((p) => cat.byKey.get(p.key)), {
        play: (t) => player.play([...new Set(shown.map((p) => cat.byKey.get(p.key)))], t),
        note: (_, i) => [who === "all" && h("b", null, `${shown[i].name}さん `), ago(shown[i].at)],
      }) : empty(who === "all" ? "まだ誰も再生していません。" : "30秒以上聴いた曲がここに残ります。"),
      page.length === 100 ? button("さらに表示", null, () => attempt(() => more(page.at(-1).at))) : "");
    markPlaying();
  };
  await more();
  return [
    h("h1", null, "履歴"),
    tabs([["自分", "#/history/me"], ["みんな", "#/history/all"]], `#/history/${who}`),
    who === "all" && !store.share && h("p.hint", null, "あなたの履歴は共有されていません。", h("a", { href: "#/account" }, "設定を変える")),
    list,
  ];
}

function queue() {
  const upcoming = player.queue.slice(player.pos + 1);
  return [
    h("h1", null, "再生待ち"),
    player.current && section("再生中", trackList([player.current], { play: () => player.toggle() })),
    upcoming.length ? section(`次に再生（${upcoming.length}）`, trackList(upcoming.slice(0, 200), {
      play: (_, i) => player.jump(player.pos + 1 + i),
      menu: (_, i) => [["再生待ちから外す", () => player.removeAt(player.pos + 1 + i)]],
    })) : empty("次に再生する曲はありません。曲の「…」から追加できます。"),
  ];
}

async function account() {
  const all = await api("ranking");
  const total = all.tracks.reduce((sum, t) => sum + t.n, 0);
  const minutes = Math.round(all.tracks.reduce((sum, t) => sum + t.n * (cat.byKey.get(t.key)?.duration ?? 0), 0) / 60);
  const top = tally(all.tracks, cat.byKey, artistsOf).slice(0, 8).map((a) => cat.artists.get(a.name));
  return [
    h("h1", null, store.name),
    h("p.sub", null, total ? `これまでに${total}回再生、およそ${minutes}分聴きました。` : "まだ再生の記録はありません。"),
    top.length > 0 && section("よく聴くアーティスト", shelf(top.map(artistCard)), "#/ranking/artists/0/me"),
    section("設定", h("div", null, h("label.setting", null,
      h("input", { type: "checkbox", checked: store.share, onchange: (e) => attempt(async () => {
        const { checked } = e.target;
        e.target.checked = store.share; // stays as it was if saving fails
        await store.setShare(checked);
        $("view").querySelector(".setting input").checked = checked;
        toast(checked ? "履歴を共有します" : "履歴の共有をやめました");
      }) }),
      h("span", null, h("b", null, "再生履歴をみんなに共有する"), h("small", null, "オフにすると、過去の分も含めて「みんな」の履歴とランキングに出なくなります。"))),
      store.github === null ? "" : store.github ? h("p.hint", null, "GitHubと連携済みです。GitHubでもログインできます。")
        : button("GitHubと連携する", "github", () => attempt(goToGithub)))),
    bridge && section("Spotify", h("div", null,
      h("p.hint", null, "ログイン済みのブラウザのSpotifyで再生します。拡張機能を一度入れてください（ZenなどFirefox系）。"),
      h("a.btn", { href: "/ame-spotify.xpi" }, "ブラウザに拡張機能を入れる"))),
    store.admin && h("p.phone-only", null, h("a.btn", { href: "#/admin" }, "管理画面を開く")),
    button("ログアウト", null, () => attempt(async () => { await api("auth/logout", "POST"); store.dispatchEvent(new Event("signed-out")); })),
  ];
}

export const views = { home, search, mv, library, album, artist, playlist, ranking, history, queue, account, months };

/** Highlights the playing track wherever it is listed. */
export function markPlaying() {
  for (const el of document.querySelectorAll("[data-key]")) {
    el.classList.toggle("current", el.getAttribute("data-key") === player.current?.key);
  }
}
