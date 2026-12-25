// The page's side of the Android app in mobile/: tells the app what the lock screen and the widgets show, and does what
// they ask for. The app keeps this page running without a window, so a widget can start music while the app is closed.
import { tally } from "./catalog.js";
import { $, artUrl } from "./dom.js";
import { closeMv } from "./mv.js";
import { closeNowPlaying, lyrics } from "./nowplaying.js";
import { audio, bridge, objectUrl, player, save, saved } from "./player.js";
import { api, attempt, store } from "./store.js";
import { artistsOf, byKeys, cat, monthName, monthly, newest, tune } from "./views.js";

const send = (kind, value) => bridge.postMessage(`${kind} ${JSON.stringify(value)}`);
const brief = (t, size = 112) => ({ title: t.title, artist: t.artist, art: t.art ? new URL(artUrl(t.art, size), location.href).href : null });

// ---- What is playing -----------------------------------------------------

let waiting = false;
function tellNow() {
  if (waiting) return; // several events come together
  waiting = true;
  queueMicrotask(() => {
    waiting = false;
    const t = player.shown, look = document.documentElement.style;
    send("now", t ? {
      ...brief(t, 512), album: t.album === "Unknown" ? "" : t.album, playing: !player.paused, time: player.time, duration: player.duration,
      liked: t.key ? store.liked("track", t.key) : null, hue: Number(look.getPropertyValue("--hue") || 212), chroma: Number(look.getPropertyValue("--chroma") || 1),
      next: player.ours ? player.queue.slice(player.pos + 1, player.pos + 5).map((n) => brief(n)) : [],
    } : null);
  });
}
for (const type of ["track", "state", "others"]) player.addEventListener(type, tellNow);
for (const type of ["seeked", "durationchange", "playing"]) audio.addEventListener(type, tellNow);
store.addEventListener("change", tellNow);
new MutationObserver(tellNow).observe(document.documentElement, { attributes: true, attributeFilter: ["style"] }); // the cover's colour

player.addEventListener("lyrics", () => send("lyrics", lyrics.map(({ time, text }) => ({ time, text }))));

// ---- What the widgets offer ----------------------------------------------

const runs = new Map(); // id -> what a tap on it plays

async function offer() {
  const [counts, week, months] = await Promise.all([api("ranking"), api("ranking?who=all&days=7"), monthly()]);
  const top = tally(counts.tracks, cat.byKey, artistsOf), taste = top.map(({ name, n }) => [name, n / top[0].n]);
  const heard = new Set(counts.tracks.map((c) => c.key)), fresh = cat.tracks.filter((t) => !heard.has(t.key));
  const liked = byKeys(store.likedIds("track")), month = months.find((m) => m.top.length);
  const list = (id, title, tracks, run = () => player.play(tracks)) => tracks.length > 0 && { id, title, tracks, run };
  const picks = [
    taste.length > 0 && list("you", "あなた向け", byKeys(counts.tracks.map((c) => c.key)), () => tune("あなた向け", taste)),
    list("liked", "お気に入り", liked, () => player.playShuffled(liked)),
    month && list(`month:${month.month}`, monthName(month.month), month.top),
    list("fresh", "まだ聴いていない曲", fresh, () => tune("まだ聴いていない曲", taste, fresh)),
    ...store.playlists.filter((p) => p.mine).slice(0, 3).map((p) => list(`playlist:${p.id}`, p.name, byKeys(p.tracks))),
    ...[...cat.albums.values()].sort(newest).slice(0, 8).map((a) => list(`album:${a.name}`, a.name, a.tracks)),
  ].filter(Boolean).slice(0, 10);
  const chart = byKeys(week.tracks.map((c) => c.key)).slice(0, 10);
  runs.clear();
  for (const { id, run } of picks) runs.set(id, run);
  chart.forEach((t, i) => runs.set(`chart:${i}`, () => player.play(chart, t)));
  send("picks", picks.map(({ id, title, tracks }) => ({ id, title, art: brief(tracks.find((t) => t.art) ?? tracks[0], 512).art })));
  send("chart", chart.map((t, i) => ({ id: `chart:${i}`, ...brief(t) })));
}

let offered = 0;
function refresh() {
  if (Date.now() - offered < 30 * 60e3) return;
  offered = Date.now();
  offer().catch(() => (offered = 0)); // offline: the widgets keep what they have
}
player.addEventListener("track", refresh);
store.addEventListener("change", () => {
  offered = 0;
  refresh();
});

// ---- Where the last visit ended ------------------------------------------

function remember() {
  if (!player.current) return;
  const from = Math.max(0, player.pos - 50);
  save("last", { keys: player.queue.slice(from, from + 500).map((t) => t.key), pos: player.pos - from, time: player.ours ? player.time : 0 });
}

function restore() {
  const last = saved("last", null);
  const queue = byKeys(last?.keys ?? []), current = cat.byKey.get(last?.keys[last.pos]);
  if (player.current || !current) return;
  player.source = queue;
  player.queue = [...queue];
  player.pos = queue.indexOf(current);
  if (!current.apple) {
    audio.addEventListener("loadedmetadata", () => player.current === current && (audio.currentTime = last.time), { once: true });
    audio.src = objectUrl(current.key);
  }
  player.emit("track");
  player.emit("state");
}

// ---- What the app asks for -----------------------------------------------

const DO = {
  play: () => player.paused && player.toggle(),
  pause: () => player.paused || player.toggle(),
  toggle: () => player.toggle(),
  next: () => player.next(),
  previous: () => player.previous(),
  seek: (time) => player.seek(Number(time)),
  skip: (n) => player.queue[player.pos + Number(n)] && player.jump(player.pos + Number(n)),
  like: () => player.shown?.key && attempt(() => store.toggleLike("track", player.shown.key, player.shown)),
  go: (id) => runs.get(id)?.(),
};
globalThis.ameDo = (name, value) => void DO[name]?.(value);

/** The back button: closes what lies over the page. False when there was nothing. */
globalThis.ameBack = () => {
  const open = [$("dialog").open && (() => $("dialog").close()), $("menu").matches(":popover-open") && (() => $("menu").hidePopover()),
    !$("mv-view").hidden && closeMv, !$("np-view").hidden && closeNowPlaying].find(Boolean);
  open?.();
  return Boolean(open);
};

/** After signing in. The app holds back what a widget asked for until it hears "ready". */
export async function start() {
  restore();
  for (const type of ["track", "state"]) player.addEventListener(type, remember);
  offered = Date.now();
  await offer().catch(() => (offered = 0));
  send("ready", true);
}
