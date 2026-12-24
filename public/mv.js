// Music videos. A video has its own sound and length, so the song stops while one is open.
import { $ } from "./dom.js";
import { announce, audio, countPlays, objectUrl, player, reportState } from "./player.js";

const video = $("video");
let list = [];
let track = null;
let resume = false; // the song was playing when the video opened

/** Plays a track's video, then the rest of `from`. */
export function watch(t, from = [t]) {
  if ($("mv-view").hidden) resume = !audio.paused;
  audio.pause();
  player.takeOver();
  list = from;
  track = t;
  player.media = video;
  $("mv-view").hidden = false;
  $("mv-title").textContent = t.title;
  $("mv-artist").textContent = t.artist;
  $("mv-error").textContent = "";
  video.poster = t.poster ? `/art/${t.poster}-480.jpg` : "";
  video.src = objectUrl(t.mv);
  video.volume = audio.volume;
  announce(t);
  video.play().catch(() => {}); // autoplay can be blocked; the controls are right there
  video.focus();
}

export function closeMv(carryOn = true) {
  if ($("mv-view").hidden) return;
  $("mv-view").hidden = true;
  if (document.fullscreenElement) document.exitFullscreen();
  video.removeAttribute("src");
  video.load(); // stops the download
  player.media = audio;
  announce(player.current ?? null);
  if (carryOn && resume) audio.play().catch(() => {});
}

$("mv-close").onclick = () => closeMv();
audio.addEventListener("play", () => closeMv(false)); // e.g. the next-track media key
video.addEventListener("ended", () => {
  const next = list[list.indexOf(track) + 1];
  if (next) return watch(next, list);
  closeMv(false);
  if (resume) player.next();
});
video.addEventListener("error", () => {
  if ($("mv-view").hidden) return;
  // Some graphics drivers fail in the middle of a video that plays fine without hardware decoding.
  $("mv-error").textContent = video.error?.code === MediaError.MEDIA_ERR_DECODE
    ? "映像の処理に失敗しました。ブラウザの設定で「ハードウェア アクセラレーション」を切ると再生できることがあります。"
    : "このMVを読み込めませんでした。";
});
countPlays(video, () => track.key);
reportState(video);
