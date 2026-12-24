// Songs playing in other apps on this PC (Spotify, a browser tab). Only the desktop app can see them:
// native/mpris.zig reports them as "ame-players" events and carries out the commands sent back.
import { toast } from "./dom.js";
import { bridge, player } from "./player.js";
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

// ---- Songs of our queue that Spotify plays for us ------------------------

const SPOTIFY = "org.mpris.MediaPlayer2.spotify";
let web = null; // the last report from Spotify's web player, by way of the add-on in extension/; null without a browser
const spotify = () => others.find((t) => t.id === (web ? "web" : SPOTIFY));
const isAd = (report) => Boolean(report?.track.includes("/ad/")); // Spotify's free plan
const order = (command, value) => bridge.postMessage(`${web ? "web" : SPOTIFY} ${command} 0 ${value}`);

/** Whether Spotify's report is about the song it was asked for. It may play another edition, with another id. */
export function accepts(song, report) {
  if (!song?.spotify || song.as || !report?.playing || isAd(report)) return false;
  return report.track.includes(song.spotify) || (song.before !== undefined && report.track !== song.before);
}

/** Asks until the song plays: Spotify may have to start first, and ignores requests while it does. */
player.addEventListener("order", async () => {
  const song = player.current;
  song.as = null;
  song.before = spotify()?.track ?? "";
  let told = false;
  for (let i = 0; i < 10;) {
    if (isAd(spotify()) && spotify().playing) {
      if (!told) toast("Spotifyの広告のあとに再生します");
      told = true;
    } else {
      if (i > 0 && spotify()?.track.includes(song.spotify)) order("Play", "/");
      else order("OpenUri", `spotify:track:${song.spotify}`);
      if (web?.signedOut) return toast("ブラウザのSpotifyにログインしてから、もう一度押してください");
      if (i > 0 && web && !web.clicked) toast("ブラウザのSpotifyのタブを一度クリックしてください。音を出す許可になります"); // browsers' autoplay rule
      else if (i === 1) toast("Spotifyの準備を待っています");
      i++;
    }
    await new Promise((done) => setTimeout(done, 3000));
    if (player.current !== song || song.as) return;
  }
  toast(web ? "Spotifyで再生できませんでした。ブラウザのSpotifyのタブを確認してください"
    : "Spotifyにつながりません。アカウントの画面から、ブラウザに拡張機能を入れてください");
});

/** Looks for a song by name in the web player. Its id there, or null. */
export async function findOnSpotify({ title, artist }) {
  const ask = encodeURIComponent(JSON.stringify([title, artist]));
  for (let i = 0; web && i < 120; i++) {
    if (web.found?.ask === ask) return web.found.id;
    if (i % 12 === 0) order("Find", ask); // again, in case the tab was still loading
    await new Promise((done) => setTimeout(done, 250));
  }
  return null;
}

const left = () => player.remote.duration - player.remote.time;

setInterval(() => {
  if (!player.remote?.playing || !player.ours) return;
  const song = player.current, enough = Math.min(30, (player.remote.duration || 60) / 2);
  if (song.heard < enough && (song.heard += .2) >= enough) { // counts like our own songs, see countPlays
    store.keep(song).then(() => api("plays", "POST", { key: song.key })).catch(() => {});
  }
  // Moves on just before the end, or Spotify would start a song of its own choice.
  if (player.remote.duration && left() < 0.7) player.next(true);
}, 200);

let players = []; // the last MPRIS reports
addEventListener("ame-players", ({ detail }) => take(players = detail));
addEventListener("ame-web", ({ detail }) => {
  web = detail ? JSON.parse(detail) : null;
  take(players);
});

/** The browser announces the web player's song as well; the add-on's report knows more. */
export function withWeb(reports, page) {
  if (!page?.title) return reports;
  return [...reports.filter((r) => r.title !== page.title && serviceOf(r.url) !== "Spotify"),
    { ...page, id: "web", app: "Spotify", url: "https://open.spotify.com/" }];
}

function take(reports) {
  const ending = player.remote && player.ours && player.remote.duration > 0 && left() < 3;
  const playing = new Set(others.filter((t) => t.playing).map((t) => t.id));
  others = merge(others, withWeb(reports, web));
  const song = player.current;
  let started = others.find((t) => t.playing && !playing.has(t.id));
  if (accepts(song, spotify())) {
    started = spotify();
    song.as = started.track;
  } else if (ending && song.as && spotify()?.track !== song.as) {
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
