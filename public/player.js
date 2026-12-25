import { $, artUrl } from "./dom.js";
import { SERVICES } from "./services.js";
import { api } from "./store.js";
import { REPEAT, nextIndex, prevIndex, shuffled } from "./wasm.js";

export const audio = $("audio");
export const bridge = globalThis.webkit?.messageHandlers?.ame; // to the desktop or phone app, which can reach Apple Music and Spotify
export const phone = Boolean(globalThis.amePhone); // set by mobile/ before the page loads
const playable = (list) => (bridge ? list : list.filter((t) => !t.apple));
export const objectUrl = (key) => `/api/audio?key=${encodeURIComponent(key)}`; // serves any R2 object, lyrics too

export const saved = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
};
export const save = (key, value) => {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private window: settings just reset */ }
};

/** Emits "track" when the shown song changes and "state" when play, pause, modes or the queue change. */
class Player extends EventTarget {
  source = []; // the list as shown, in order
  queue = [];  // play order
  pos = -1;
  media = audio; // what the media keys control: the video while one is open, see mv.js
  repeat = saved("repeat", REPEAT.all);
  shuffle = saved("shuffle", false);
  remote = null; // a song in another app while that one is in charge, see remote.js

  get current() {
    return this.queue[this.pos];
  }

  // What the bar and the now-playing screen show: another app's song, or one of our queue, whoever plays it.
  get shown() {
    return this.ours ? this.current : this.remote;
  }
  get paused() {
    return this.remote ? !this.remote.playing : audio.paused;
  }
  get time() {
    return this.remote ? this.remote.time : audio.currentTime;
  }
  get duration() {
    return (this.remote ? this.remote.duration : audio.duration) || 0;
  }

  /** False while another app plays something of its own: then its queue counts, not ours. */
  get ours() {
    return !this.remote || Boolean(this.current?.as && this.remote.track === this.current.as);
  }

  /** The name of whatever plays the shown song, or undefined for our own files. */
  get via() {
    return this.remote?.app ?? (this.shown?.apple ? "Apple Music" : undefined);
  }

  seek(time) {
    if (this.remote) this.remote.seek(Math.max(0, time));
    else this.media.currentTime = time;
  }

  /** Our own sound starts: the other app pauses and leaves the bar. */
  takeOver() {
    if (!this.remote) return;
    if (this.remote.playing) this.remote.send("Pause");
    this.remote = null;
    this.emit("track");
  }

  emit(type) {
    this.dispatchEvent(new Event(type));
  }

  /** Plays `list` from `track`, or from the start (a random start when shuffling). */
  play(list, track) {
    if (track?.apple && !bridge) return void open(SERVICES[saved("service", "Apple Music")](track), "_blank", "noreferrer");
    list = playable(list);
    if (!list.length) return;
    this.source = [...list];
    this.queue = this.order(track);
    this.pos = track ? this.queue.indexOf(track) : 0;
    this.start();
  }

  playShuffled(list) {
    this.shuffle = true;
    save("shuffle", true);
    this.play(list);
  }

  /** Plays `list` as it is ordered, for stations. */
  playInOrder(list) {
    this.shuffle = false;
    save("shuffle", false);
    this.play(list);
  }

  order(first) {
    if (!this.shuffle) return [...this.source];
    const rest = shuffled(this.source.filter((t) => t !== first));
    return first ? [first, ...rest] : rest;
  }

  start() {
    const { current, remote } = this;
    if (current.apple) {
      current.heard = 0;
      if (remote && remote.track === current.as) { // the same song again
        remote.seek(0);
        return remote.send("Play");
      }
      audio.removeAttribute("src"); // or the play key would bring back the song before
      audio.load();
      this.remote = null;
      this.emit("order"); // remote.js has Apple Music or Spotify play it
    } else {
      if (remote?.playing) remote.send("Pause");
      this.remote = null;
      audio.src = objectUrl(current.key);
      audio.play().catch(() => {}); // autoplay can be blocked; the user presses play
    }
    this.emit("track");
    this.emit("state");
  }

  jump(pos) {
    this.pos = pos;
    this.start();
  }

  /** `ended`: the song ran out by itself, so "repeat one" applies; the next button always moves on. */
  next(ended = false) {
    if (!this.ours) return this.remote.send("Next");
    if (!this.queue.length) return;
    const mode = !ended && this.repeat === REPEAT.one ? REPEAT.all : this.repeat;
    const pos = nextIndex(this.pos, this.queue.length, mode);
    if (pos < 0) {
      audio.pause();
      this.remote?.send("Pause");
    } else this.jump(pos);
  }

  previous() {
    if (!this.ours) return this.remote.send("Previous");
    if (!this.queue.length) return;
    if (this.time > 3) this.seek(0);
    else this.jump(prevIndex(this.pos, this.queue.length));
  }

  toggle() {
    if (this.remote) return this.remote.send("PlayPause");
    if (this.media === audio && this.current?.apple) return this.start();
    if (!this.media.currentSrc || (this.media === audio && !this.current)) return;
    this.media.paused ? this.media.play().catch(() => {}) : this.media.pause();
  }

  /** Adds tracks right after the current one, or at the end. Starts playing when nothing was. */
  enqueue(tracks, next) {
    tracks = playable(tracks);
    if (!this.current) return this.play(tracks);
    this.queue.splice(next ? this.pos + 1 : this.queue.length, 0, ...tracks);
    this.source.push(...tracks);
    this.emit("state");
  }

  removeAt(i) {
    const [track] = this.queue.splice(i, 1);
    this.source.splice(this.source.lastIndexOf(track), 1);
    if (i < this.pos) this.pos--;
    this.emit("state");
  }

  toggleShuffle() {
    this.shuffle = !this.shuffle;
    save("shuffle", this.shuffle);
    if (this.current) {
      const { current } = this; // reorder around the playing song without restarting it
      this.queue = this.order(current);
      this.pos = this.queue.indexOf(current);
    }
    this.emit("state");
  }

  cycleRepeat() {
    this.repeat = (this.repeat + 1) % 3;
    save("repeat", this.repeat);
    this.emit("state");
  }

  stop() {
    audio.pause();
    audio.removeAttribute("src");
    this.source = this.queue = [];
    this.pos = -1;
    announce(null);
    this.emit("state");
  }
}
export const player = new Player();

/** Counts a play after 30 s, or half of a shorter song, actually heard: seeking does not count. */
export function countPlays(el, keyOf) {
  let heard, counted, last;
  el.addEventListener("loadstart", () => ([heard, counted, last] = [0, false, 0]));
  el.addEventListener("timeupdate", () => {
    const step = el.currentTime - last;
    last = el.currentTime;
    if (counted || step <= 0 || step > 2) return;
    heard += step;
    if (heard < Math.min(30, (el.duration || 60) / 2)) return;
    counted = true;
    api("plays", "POST", { key: keyOf() }).catch(() => {}); // a missed count is not worth interrupting for
  });
}

audio.volume = saved("volume", 1);
export function setVolume(v) {
  audio.volume = v;
  save("volume", v);
}

audio.addEventListener("play", () => {
  player.takeOver();
  player.emit("state");
});
audio.addEventListener("pause", () => player.emit("state"));
audio.addEventListener("ended", () => player.next(true));
countPlays(audio, () => player.current?.key);

// ---- OS media controls (lock screen, MPRIS, media keys) ----------------

const media = navigator.mediaSession; // undefined in old browsers

/** Shows a track in the OS, or clears it. */
export function announce(track) {
  if (!media) return;
  const { title, artist, album, art } = track ?? {};
  media.metadata = track && new MediaMetadata({
    title, artist, album,
    artwork: art ? [112, 512].map((s) => ({ src: artUrl(art, s), sizes: `${s}x${s}`, type: "image/jpeg" })) : [],
  });
}

/** Keeps the OS seek bar and play state in step with an element while it is the one in charge. */
export function reportState(el) {
  if (!media) return;
  const position = () => {
    if (player.media !== el || !Number.isFinite(el.duration)) return;
    media.setPositionState({ duration: el.duration, position: Math.min(el.currentTime, el.duration) });
  };
  const state = () => {
    if (player.media === el) media.playbackState = el.paused ? "paused" : "playing";
  };
  for (const type of ["seeked", "loadedmetadata"]) el.addEventListener(type, position);
  for (const type of ["play", "pause"]) el.addEventListener(type, state);
}

reportState(audio);
player.addEventListener("track", () => announce(player.current?.apple ? null : player.current ?? null)); // Apple Music announces its own
if (media) {
  // No seekbackward/seekforward: iOS would show them instead of previous/next.
  media.setActionHandler("play", () => player.media.play());
  media.setActionHandler("pause", () => player.media.pause());
  media.setActionHandler("previoustrack", () => player.previous());
  media.setActionHandler("nexttrack", () => player.next());
  media.setActionHandler("seekto", (d) => (player.media.currentTime = d.seekTime));
}
