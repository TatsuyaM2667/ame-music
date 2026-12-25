// The full-screen "now playing" sheet, its lyrics, and the colours the whole app takes from the cover.
import { $, artUrl, cover } from "./dom.js";
import { activeTime, parseLrc } from "./lyrics.js";
import { watch } from "./mv.js";
import { audio, objectUrl, player } from "./player.js";
import { findLyrics } from "./services.js";
import { runVisualizer } from "./visualizer.js";
import { dominantHue } from "./wasm.js";

const calm = matchMedia("(prefers-reduced-motion: reduce)");

// Runs an animation and resolves when it ends; does nothing when the user asked for less motion.
function motion(el, frames, options) {
  if (calm.matches) return Promise.resolve();
  return el.animate(frames, { easing: "cubic-bezier(.22,1,.36,1)", ...options }).finished.catch(() => {});
}

// Fades `el` in over its earlier siblings, then drops them.
async function fadeOver(parent, el, duration) {
  parent.append(el);
  await motion(el, { opacity: [0, 1] }, { duration, easing: "ease" });
  while (el.previousSibling) el.previousSibling.remove();
}

async function showBigArt(t) {
  const box = $("big-art");
  if (!t.art) return box.replaceChildren(cover(null, t.title, 512));
  const img = new Image();
  img.alt = "";
  img.src = artUrl(t.art, 512);
  await img.decode().catch(() => {}); // keep the old cover up until the new one can be drawn
  if (player.shown !== t) return;
  fadeOver(box, img, 500);
}

// Bakes the blur into a small canvas once. A live CSS blur behind moving layers dropped to a few fps.
function blurred(img, round) {
  const tiny = document.createElement("canvas");
  tiny.width = tiny.height = 6;
  tiny.getContext("2d").drawImage(img, 0, 0, 6, 6);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(tiny, 0, 0, 128, 128);
  if (round) { // fade the edge out so the rotating blob has no visible outline
    const fade = ctx.createRadialGradient(64, 64, 10, 64, 64, 64);
    fade.addColorStop(0, "#000");
    fade.addColorStop(1, "transparent");
    ctx.globalCompositeOperation = "destination-in";
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, 128, 128);
  }
  return canvas;
}

/** Dyes the obi, and a hint of everything else, in the main colour of the cover. See style.css. */
function tint(img) {
  const hue = dominantHue(img);
  document.documentElement.style.setProperty("--hue", Math.max(0, hue));
  document.documentElement.style.setProperty("--chroma", hue < 0 ? 0 : 1);
}

async function showBackdrop(t) {
  const layer = document.createElement("div");
  layer.className = "layer";
  if (t.art) {
    const img = new Image();
    img.crossOrigin = "anonymous"; // covers of other services: without it their pixels cannot be read
    img.src = artUrl(t.art, 112);
    const ok = await img.decode().then(() => true, () => false);
    if (player.shown !== t) return;
    if (ok) tint(img);
    if (ok) layer.append(blurred(img, false), blurred(img, true), blurred(img, true));
  }
  fadeOver($("backdrop"), layer, 1200);
}

// ---- Lyrics ------------------------------------------------------------

export let lyrics = [];  // timed lines, each with its element in `el`; empty when untimed
let sungTime = null;     // time stamp of the highlighted line
let lyricsTrack = null;  // drops responses that arrive after the track changed
let browsing = 0;        // timer id while the user scrolls by hand; auto-scroll waits for it

async function libraryLyrics(t) {
  const res = await fetch(objectUrl(t.lrc));
  if (!res.ok) throw new Error(`lyrics ${res.status}`);
  return res.text();
}

async function loadLyrics(t) {
  lyricsTrack = t;
  lyrics = [];
  sungTime = null;
  stopBrowsing();
  $("lyrics").replaceChildren();
  $("lyrics").scrollTop = 0;
  $("np-view").classList.toggle("has-lyrics", Boolean(t.lrc));
  player.emit("lyrics");
  if (!t.lrc && !player.remote) return;
  try {
    const { synced, lines } = parseLrc(t.lrc ? await libraryLyrics(t) : await findLyrics(t) ?? "");
    if (lyricsTrack !== t) return;
    $("np-view").classList.add("has-lyrics");
    if (!lines.length) return $("np-view").classList.remove("has-lyrics");
    for (const line of lines) {
      line.el = document.createElement(line.end ? "div" : synced ? "button" : "p");
      line.el.textContent = line.text;
      if (line.end) {
        line.el.className = "dots";
        line.el.append(...[0, 1, 2].map(() => document.createElement("i")));
      } else if (synced) line.el.onclick = () => {
        stopBrowsing();
        player.seek(line.time);
        syncLyrics();
      };
    }
    $("lyrics").replaceChildren(...lines.map((l) => l.el));
    if (synced) lyrics = lines;
    player.emit("lyrics");
    motion($("lyrics"), { opacity: [0, 1] }, { duration: 600 });
    syncLyrics();
    markSung(); // also sets the blur before the first line is sung
  } catch {
    if (lyricsTrack === t) $("lyrics").textContent = "歌詞を読み込めませんでした";
  }
}

function syncLyrics() {
  // timeupdate fires about every 250 ms, so look slightly ahead to avoid lagging the voice.
  const now = player.time + 0.15;
  const time = activeTime(lyrics, now);
  const rest = lyrics.find((l) => l.end && l.time === time);
  if (rest) rest.el.style.setProperty("--progress", (now - rest.time) / (rest.end - rest.time));
  if (time === sungTime) return;
  sungTime = time;
  const from = linePositions(); // before the dots appear or vanish and shift the lines
  markSung();
  scrollLyrics(from);
}

const linePositions = () => lyrics.map(({ el }) => (el.offsetParent ? el.offsetTop - $("lyrics").scrollTop : null));

function markSung() {
  const active = lyrics.findIndex((l) => l.time === sungTime);
  lyrics.forEach((l, i) => {
    const sung = l.time === sungTime;
    l.el.classList.toggle("sung", sung);
    l.el.style.setProperty("--far", sung ? 0 : Math.min(Math.abs(i - active), 5));
  });
}

// Jumps to the sung line, then lets each line glide from where it was, slightly after the one above it.
function scrollLyrics(from) {
  if (browsing) return;
  const active = lyrics.findIndex((l) => l.time === sungTime);
  const box = $("lyrics");
  box.scrollTop = active < 0 ? 0 : lyrics[active].el.offsetTop - box.clientHeight * 0.35;
  if (!from) return;
  const height = box.clientHeight;
  const to = linePositions();
  lyrics.forEach(({ el }, i) => {
    if (from[i] === null || to[i] === null) return; // dots that just appeared or vanished
    const moved = Math.max(-height, Math.min(height, from[i] - to[i]));
    if (!moved || to[i] < -height || to[i] > height * 2) return; // still, or off screen for the whole move
    motion(el, { transform: [`translateY(${moved}px)`, "translateY(0)"] }, {
      duration: 750,
      delay: Math.max(0, Math.min(i - active + 1, 10)) * 35,
      fill: "backwards",
      composite: "add", // a move that starts during another one continues from where it is
    });
  });
}

function stopBrowsing() {
  clearTimeout(browsing);
  browsing = 0;
  $("lyrics").classList.remove("browsing");
}

$("lyrics").onwheel = $("lyrics").ontouchmove = () => {
  clearTimeout(browsing);
  $("lyrics").classList.add("browsing");
  browsing = setTimeout(() => {
    stopBrowsing();
    if (lyrics.length) scrollLyrics(linePositions());
  }, 4000);
};

// ---- Opening and closing -----------------------------------------------

export function toggleNowPlaying() {
  if (!player.shown && $("np-view").hidden) return;
  const toggle = () => {
    const view = $("np-view");
    view.hidden = !view.hidden;
    view.style.translate = ""; // left over from a swipe
    view.classList.remove("dragging");
    if (!view.hidden && lyrics.length) scrollLyrics(); // could not scroll while hidden
    $("now-playing").setAttribute("aria-expanded", String(!view.hidden));
    runVisualizer();
  };
  if (document.startViewTransition && !calm.matches) {
    document.startViewTransition(toggle).ready.catch(() => {}); // rejects when a second click skips it
  } else if ($("np-view").hidden) {
    toggle();
    motion($("np-view"), { translate: ["0 100%", "0 0"] }, { duration: 450 });
  } else motion($("np-view"), { translate: [$("np-view").style.translate || "0 0", "0 100%"] }, { duration: 260 }).then(toggle);
}
// Swipe down to close. Swipes on the lyrics scroll them instead.
let drag = null;
$("np-view").onpointerdown = (e) => {
  if (e.pointerType === "mouse" || !e.isPrimary || e.target.closest("#lyrics, button")) return;
  drag = { y: e.clientY, moved: 0, speed: 0, at: e.timeStamp };
  $("np-view").setPointerCapture(e.pointerId);
};
$("np-view").onpointermove = (e) => {
  if (!drag || !e.isPrimary) return;
  const moved = Math.max(0, e.clientY - drag.y);
  drag.speed = (moved - drag.moved) / Math.max(1, e.timeStamp - drag.at); // px per ms
  drag.moved = moved;
  drag.at = e.timeStamp;
  $("np-view").classList.toggle("dragging", moved > 0);
  $("np-view").style.translate = `0 ${moved}px`;
};
$("np-view").onpointerup = $("np-view").onpointercancel = (e) => {
  if (!drag || !e.isPrimary) return;
  const { moved, speed, at } = drag;
  drag = null;
  const flicked = speed > 0.5 && moved > 30 && e.timeStamp - at < 100;
  if (e.type === "pointerup" && (flicked || moved > $("np-view").clientHeight * 0.25)) return toggleNowPlaying();
  $("np-view").style.translate = "";
  $("np-view").classList.remove("dragging");
  if (moved) motion($("np-view"), { translate: [`0 ${moved}px`, "0 0"] }, { duration: 400 });
};

$("now-playing").onclick = $("lyrics-btn").onclick = toggleNowPlaying;
$("big-mv").onclick = () => watch(player.current);
$("np-close").onclick = () => {
  toggleNowPlaying();
  $("now-playing").focus();
};
export const closeNowPlaying = () => $("np-view").hidden || toggleNowPlaying();

audio.addEventListener("timeupdate", syncLyrics);
setInterval(() => player.remote && syncLyrics(), 250);
player.addEventListener("track", () => {
  const t = player.shown;
  if (!t) return closeNowPlaying();
  showBigArt(t);
  showBackdrop(t);
  $("big-title").textContent = t.title;
  $("big-mv").hidden = !t.mv;
  $("big-artist").textContent = [t.artist, t.album !== "Unknown" && t.album, (t.app ?? (t.apple && "Apple Music")) && `${t.app ?? "Apple Music"}で再生`].filter(Boolean).join("\n");
  motion($("big-title").parentElement, { opacity: [0, 1], transform: ["translateY(12px)", "none"] }, { duration: 500 });
  loadLyrics(t);
});
