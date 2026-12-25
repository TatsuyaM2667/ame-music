// Songs that something else plays: Apple Music's web player, reported as "ame-web" events by native/web.zig or the phone
// app, and other apps on this PC, reported as "ame-players" events by native/mpris.zig. Both carry out commands sent back.
import { toast } from "./dom.js";
import { bridge, phone, player } from "./player.js";
import { serviceOf } from "./services.js";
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
    bridge.postMessage(`${this.id} ${command} ${value} ${this.track}`);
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

// ---- Songs of our queue that Apple Music plays for us --------------------

let web = null; // the last report from Apple Music's web player, see extension/apple.js; null while it is not there
const order = (command, text) => bridge.postMessage(`web ${command} 0 ${text}`);

/** Whether Apple Music has started the song it was asked for. */
export const accepts = (song, report) => Boolean(song?.apple && !song.as && report?.playing && report.track === song.apple);

/** Asks until the song plays: the web player may have to load first. */
player.addEventListener("order", async () => {
  const song = player.current;
  song.as = null;
  for (let i = 0; i < 10; i++) {
    order("Open", song.apple);
    if (i > 0 && web && !web.clicked) toast("ブラウザのApple Musicのタブを一度クリックしてください。音を出す許可になります"); // browsers' autoplay rule
    else if (i === 1) toast("Apple Musicの準備を待っています");
    await new Promise((done) => setTimeout(done, 3000));
    if (player.current !== song || song.as) return;
  }
  if (web) toast("Apple Musicで再生できませんでした。配信が終わった曲かもしれません");
  else toast(phone ? "Apple Musicにつながりません。通信状況を確認してください" : "Apple Musicにつながりません。アカウントの画面から、ブラウザに拡張機能を入れてください");
});

let counted = now();
setInterval(() => {
  const passed = now() - counted; // a hidden page is woken up less often
  counted = now();
  if (!player.remote?.playing || !player.ours) return;
  const song = player.current, enough = Math.min(30, (player.remote.duration || 60) / 2);
  if (song.heard < enough && (song.heard += passed) >= enough) { // counts like our own songs, see countPlays
    store.keep(song).then(() => api("plays", "POST", { key: song.key })).catch(() => {});
  }
}, 1000);

let players = []; // the last MPRIS reports
addEventListener("ame-players", ({ detail }) => take(players = detail));
addEventListener("ame-web", ({ detail }) => {
  const before = web;
  web = detail ? JSON.parse(detail) : null;
  const over = web?.ended && !before?.ended && player.current?.as === web.track;
  take(players);
  if (over) player.next(true);
});

/** The browser announces the web player's song as well; the add-on's report knows more. */
export function withWeb(reports, page) {
  if (!page?.title) return reports;
  return [...reports.filter((r) => r.title !== page.title && serviceOf(r.url) !== "Apple Music"),
    { ...page, id: "web", app: "Apple Music", url: "https://music.apple.com/" }];
}

let invited = false;
function take(reports) {
  const playing = new Set(others.filter((t) => t.playing).map((t) => t.id));
  others = merge(others, withWeb(reports, web));
  const song = player.current;
  let started = others.find((t) => t.playing && !playing.has(t.id));
  if (accepts(song, web)) {
    started = others.find((t) => t.id === "web");
    song.as = started.track;
    if (web.signedOut && !invited) toast(phone ? "試聴です。アカウントの画面からApple Musicにログインすると、最後まで聴けます" : "試聴です。ブラウザのApple Musicにログインすると、最後まで聴けます");
    invited = web.signedOut;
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
