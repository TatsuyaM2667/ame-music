// Songs that something else plays: Apple Music's or Spotify's web player, reported as "ame-web" events by native/web.zig or the phone
// app, and other apps on this PC, reported as "ame-players" events by native/mpris.zig. Both carry out commands sent back.
import { toast } from "./dom.js";
import { bridge, phone, player, saved } from "./player.js";
import { SERVICES, serviceOf } from "./services.js";
import { api, store } from "./store.js";

const now = () => performance.now() / 1000;

/** A song in another app. It has the fields of a library track that the bar and the now-playing screen use. */
class RemoteTrack {
  constructor(report) {
    this.update(report);
  }

  update(report) {
    Object.assign(this, report, { app: serviceOf(report.url) ?? report.app, at: now() });
  }

  get time() {
    const time = this.position + (this.playing ? now() - this.at : 0);
    return this.duration ? Math.min(time, this.duration) : time;
  }

  seek(time) {
    this.send("SetPosition", Math.round(time * 1e6)); // microseconds
    this.position = time;
    this.at = now();
  }

  send(command, value = 0) {
    bridge.postMessage(`${this.id.startsWith("web") ? "web" : this.id} ${command} ${value} ${this.track}`);
  }
}

const same = (a, b) => ["id", "title", "artist", "album", "art", "duration"].every((k) => a[k] === b[k]);

/** Takes over `track` objects that still describe the same song, so whoever holds one sees it change. */
export function merge(tracks, reports) {
  return reports.filter((r) => r.title).map((r) => {
    const known = tracks.find((t) => same(t, r));
    known?.update(r);
    return known ?? new RemoteTrack(r);
  });
}

/** Which of the other apps to show: the one that just started, else the one already shown, else any if AME has no song. */
export function choose(started, tracks, shown, busy) {
  return started ?? tracks.find((t) => t.id === shown?.id) ?? (busy ? null : tracks.find((t) => t.playing) ?? tracks[0]) ?? null;
}

export let others = [];
let first = true;

function show(track) {
  const changed = track !== player.remote;
  player.remote = track;
  if (changed) player.emit("track");
  player.emit("state");
}

// ---- Songs of our queue that a web player plays for us -------------------

const NAMES = { apple: "Apple Music", spotify: "Spotify" };
let webs = {}; // the last report of each web player, see extension/; without the ones that are not there
const order = (command, text) => bridge.postMessage(`web ${command} 0 ${text}`); // a text with "/" in front is for Spotify
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const isAd = (report) => Boolean(report?.playing && report.track.includes("/ad/")); // Spotify's free plan

/** Whether the web player has started the song it was asked for. `song.by` is the service that was asked. */
export function accepts(song, report) {
  if (!song?.apple || song.as || !report?.playing || report.service !== song.by) return false;
  if (report.service === "spotify") return report.track === `/track/${song.spotify}`;
  return report.track === song.apple && (song.preview || !report.signedOut);
}

/** What the user can do about an error of Apple's player. */
export const advice = (reason, text = "") =>
  text.includes("NotSupportedError") ? "ブラウザのイコライザーや音量を変える拡張機能が、Apple Musicの再生を妨げています。その拡張機能を切るか、AMEの拡張機能を最新版にしてください"
    : ["MEDIA_LICENSE", "MEDIA_KEY", "MEDIA_SESSION", "MEDIA_CERTIFICATE", "WIDEVINE_CDM_EXPIRED"].includes(reason) ? "ブラウザがApple Musicの再生許可を得られませんでした。ブラウザを最新版に更新してください（Zenは1.28以降）"
    : reason === "NOT_FOUND" || reason.startsWith("CONTENT_") ? "この曲はApple Musicで再生できません"
      : reason === "SUBSCRIPTION_ERROR" ? "Apple Musicの加入状況を確認してください"
        : reason === "DEVICE_LIMIT" ? "ほかの機器でApple Musicを再生中です" : `Apple Musicでエラーが起きました（${reason}）`;

const notes = []; // for the record that the user can copy
const note = (text) => {
  notes.push(`${new Date().toLocaleTimeString("ja-JP")} ${text}`);
  if (notes.length > 50) notes.shift();
};
export const record = () => [navigator.userAgent, `再生に使うサービス: ${saved("source", "apple")}`,
  ...["apple", "spotify"].map((s) => `${NAMES[s]}: ${!webs[s] ? "つながっていません" : `${webs[s].signedOut ? "ログインしていません" : "ログイン済み"}、${webs[s].clicked ? "音の許可あり" : "音の許可なし"}、${webs[s].playing ? "再生中" : "停止中"}`}`),
  "", ...(notes.length ? notes : ["エラーの記録はありません"])].join("\n");

let turn = 0;
/** Tries the services one after the other: the chosen one, the other one, and at last Apple's 90 seconds for those without a login. */
player.addEventListener("order", async () => {
  const song = player.current, mine = ++turn, over = () => mine !== turn || player.current !== song || song.as;
  song.as = null;
  const source = saved("source", "apple");
  if (phone && source !== "apple") { // the app of the service plays it, out of our sight
    return bridge.postMessage(`outside ${JSON.stringify({ app: source, title: song.title, artist: song.artist, url: SERVICES[source === "spotify" ? "Spotify" : "Apple Music"](song) })}`);
  }
  const ways = phone ? [] : source === "spotify" ? ["spotify", "apple"] : ["apple", "spotify"];
  for (const way of [...ways, "preview"]) {
    song.preview = way === "preview";
    if (song.preview && !webs.apple?.signedOut && webs.apple?.error?.id === song.apple) break; // it would only fail again
    song.by = way === "spotify" ? "spotify" : "apple";
    await (way === "spotify" ? askSpotify : askApple)(song, over);
    if (over()) return;
  }
  note(`${song.title} / ${song.artist}: どのサービスでも再生できませんでした`);
  if (webs.apple?.error?.id === song.apple) return toast(advice(webs.apple.error.reason, webs.apple.error.text));
  toast(phone ? (webs.apple ? "Apple Musicで再生できませんでした。アカウントの画面で、再生に使うアプリを選べます" : "Apple Musicにつながりません。通信状況を確認してください")
    : Object.keys(webs).length ? "再生できませんでした。ブラウザのApple MusicかSpotifyのタブを確認してください" : "ブラウザにつながりません。アカウントの画面から、拡張機能を入れてください");
});

const nudge = (i, service) => {
  if (i > 0 && webs[service] && !webs[service].clicked) toast(`ブラウザの${NAMES[service]}のタブを一度クリックしてください。音を出す許可になります`); // browsers' autoplay rule
  else if (i === 1) toast("再生の準備をしています");
};

/** Asks until the song plays: the web player may have to load first. */
async function askApple(song, over) {
  const before = webs.apple?.error?.at; // an earlier try
  const refused = () => webs.apple?.error?.id === song.apple && webs.apple.error.at !== before;
  const useless = () => refused() || (!song.preview && webs.apple?.signedOut);
  for (let i = 0; i < (phone ? 10 : 5) && !useless(); i++) {
    order("Open", song.apple);
    nudge(i, "apple");
    for (let n = 0; n < 12 && !over() && !useless(); n++) await wait(250);
    if (over()) return;
  }
  if (refused() && !song.preview) toast(`${advice(webs.apple.error.reason, webs.apple.error.text)}${phone ? "" : "。Spotifyで探します"}`);
  if (useless() && webs.apple.playing) order("Pause", song.apple); // the preview that started meanwhile
}

/** Has Spotify's page look the song up by its names, then plays what it found. */
async function askSpotify(song, over) {
  const ask = `/${encodeURIComponent(JSON.stringify([song.title, song.artists?.[0] ?? song.artist]))}`;
  for (let i = 0; song.spotify === undefined && i < 6; i++) {
    order("Find", ask); // again, in case the tab was still loading
    nudge(i, "spotify");
    for (let n = 0; n < 12 && !over() && webs.spotify?.found?.ask !== ask; n++) await wait(250);
    if (over()) return;
    if (webs.spotify?.found?.ask === ask) song.spotify = webs.spotify.found.id;
  }
  if (!song.spotify) {
    song.spotify = undefined; // asks again next time
    return;
  }
  let told = false;
  for (let i = 0; i < 6;) {
    if (webs.spotify?.signedOut) return toast("ブラウザのSpotifyにログインすると、Spotifyでも再生できます");
    if (isAd(webs.spotify)) {
      if (!told) toast("Spotifyの広告のあとに再生します");
      told = true;
    } else {
      order("Open", `/track/${song.spotify}`);
      nudge(i++, "spotify");
    }
    for (let n = 0; n < 12 && !over(); n++) await wait(250);
    if (over()) return;
  }
}

const left = () => player.remote.duration - player.remote.time;
let counted = now();
setInterval(() => {
  const passed = now() - counted; // a hidden page is woken up less often
  counted = now();
  if (!player.remote?.playing || !player.ours) return;
  const song = player.current, enough = Math.min(30, (player.remote.duration || 60) / 2);
  if (song.heard < enough && (song.heard += passed) >= enough) { // counts like our own songs, see countPlays
    store.keep(song).then(() => api("plays", "POST", { key: song.key })).catch(() => {});
  }
  // Moves on just before the end, or Spotify would start a song of its own choice.
  if (song.by === "spotify" && player.remote.duration && left() < 0.7) player.next(true);
}, 200);

// Apps that play anything: browsers, what is built on them (Discord and others), and video players.
const GENERAL = /firefox|zen|chrom|brave|vivaldi|opera|edge|librewolf|floorp|waterfox|epiphany|sandboxed|vlc|mpv|totem|showtime|celluloid|haruna|smplayer|kodi/i;

/** Whether a report is about music. Those apps have to say so with the address of a music service or an audio file. */
export function musical({ id, app, url }) {
  if (!GENERAL.test(`${id} ${app}`)) return true;
  const service = serviceOf(url);
  return service ? service !== "YouTube" : /^file:.*\.(mp3|m4a|flac|ogg|opus|wav|aac)$/i.test(url ?? "");
}

let players = []; // the last MPRIS reports
addEventListener("ame-players", ({ detail }) => take(players = detail.filter(musical)));
addEventListener("ame-web", ({ detail }) => {
  if (!detail) webs = {}; // the browser is gone
  else {
    const report = { service: "apple", ...JSON.parse(detail) };
    if (report.answer) return answers.set(report.answer.ask, report.answer);
    const before = webs[report.service];
    if (report.title === undefined) delete webs[report.service]; // its tab was closed
    else webs[report.service] = report;
    if (report.error && report.error.at !== before?.error?.at) note(`Apple Music ${report.error.id}: ${report.error.reason} ${report.error.text}`);
    if (report.ended && !before?.ended && player.current?.as === report.track) {
      take(players);
      return player.next(true);
    }
  }
  take(players);
});

/** The browser announces a web player's song as well; the add-on's report knows more. */
export function withWeb(reports, page) {
  if (!page?.title) return reports;
  const app = NAMES[page.service];
  return [...reports.filter((r) => r.title !== page.title && serviceOf(r.url) !== app),
    { ...page, id: page.service === "spotify" ? "web-spotify" : "web", app, url: SERVICES[app]({ ...page, apple: undefined }) }];
}

const answers = new Map();
/** Asks a web player's page about the member's music, see extension/. Rejects when nobody answers. */
export async function question(service, what, seconds = 15) {
  if (!webs[service]) throw new Error(`ブラウザで${NAMES[service]}を開いてログインしてから、もう一度押してください`);
  const ask = service === "spotify" ? `/${what}` : what;
  answers.delete(ask);
  order("Ask", ask);
  for (let n = 0; n < seconds * 10 && !answers.has(ask); n++) await wait(100);
  const found = answers.get(ask);
  answers.delete(ask);
  if (!found) throw new Error(`${NAMES[service]}から返事がありません。拡張機能を最新版（3.2）に入れ直してください`);
  if (found.error) {
    note(`${NAMES[service]} ${ask}: ${found.error}`);
    throw new Error(`${NAMES[service]}から取り込めませんでした（${found.error}）`);
  }
  return found;
}
/** Whether a web player is there, with its login. */
export const ready = (service) => Boolean(webs[service] && !webs[service].signedOut);

let invited = false;
function take(reports) {
  const ending = player.remote && player.ours && player.remote.duration > 0 && left() < 3;
  const playing = new Set(others.filter((t) => t.playing).map((t) => t.id));
  others = merge(others, Object.values(webs).reduce(withWeb, reports));
  const song = player.current, web = Object.values(webs).find((w) => accepts(song, w));
  let started = others.find((t) => t.playing && !playing.has(t.id));
  if (web) {
    started = others.find((t) => t.service === web.service) ?? started;
    song.as = web.track;
    if (web.signedOut && !invited) toast(phone ? "試聴です。アカウントの画面からApple Musicにログインすると、最後まで聴けます" : "試聴です。ブラウザのApple Musicにログインすると、最後まで聴けます");
    invited = web.signedOut;
  } else if (ending && song.by === "spotify" && song.as && webs.spotify && webs.spotify.track !== song.as) {
    return player.next(true); // it ended between two looks at the clock
  }
  if (started && !first) { // one thing plays at a time
    player.media.pause();
    for (const t of others) if (t.playing && t !== started) t.send("Pause");
  }
  first = false;
  show(choose(started, others, player.remote, Boolean(player.current)));
  player.emit("others");
}

/** Brings another app's song to the bar, and starts or pauses it. */
export function control(track) {
  if (!track.playing) {
    player.media.pause();
    for (const t of others) if (t.playing) t.send("Pause");
  }
  track.send("PlayPause");
  show(track);
}

bridge?.postMessage("hello"); // asks for the first report
