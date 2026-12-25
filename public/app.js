// Entry point: session, routing, sidebar and the player bar.
import { admin } from "./admin.js";
import { $, cover, h, icon, toast } from "./dom.js";
import { closeNowPlaying } from "./nowplaying.js";
import { closeMv } from "./mv.js";
import { audio, phone, player, setVolume } from "./player.js";
import { api, attempt, goToGithub, signIn, store } from "./store.js";
import "./remote.js";
import { loadCatalog, markPlaying, views } from "./views.js";
import { REPEAT, fmtTime } from "./wasm.js";

// ---- Routing -----------------------------------------------------------

const scrolls = new Map(); // where each page was left, for the back button
let shown = null;
const pages = { ...views, admin };
let ready = false;

const parts = () => location.hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);

async function render() {
  if (!ready) return;
  const hash = location.hash || "#/home";
  const [name = "home", ...args] = parts();
  if (shown) scrolls.set(shown, $("main").scrollTop);
  const same = shown === hash;
  shown = hash;
  let content;
  try {
    content = Object.hasOwn(pages, name) ? await pages[name](...args) : null;
  } catch (err) {
    content = [h("div.empty", null, h("p", null, err.message), h("button.btn.main", { onclick: render }, "もう一度読み込む"))];
  }
  if (shown !== hash || !ready) return; // the user moved on while this page was loading
  content ??= [h("div.empty", null, h("p", null, "このページは見つかりません。削除されたか、名前が変わった可能性があります。"), h("a.btn.main", { href: "#/home" }, "ホームへ"))];
  $("view").replaceChildren(...content.filter(Boolean));
  $("main").scrollTop = scrolls.get(hash) ?? 0;
  if (!same) closeSheets();
  markPlaying();
  renderNav();
}

const NAV = [["home", "ホーム"], ["search", "検索"], ["library", "ライブラリ"], ["mv", "MV"], ["ranking", "ランキング"], ["history", "履歴"]];

function renderNav() {
  const [current = "home"] = parts();
  const item = (name, label) => h("a", { href: `#/${name}`, "aria-current": name === current ? "page" : null, onclick: closeSheets }, h("span", null, label));
  $("nav").replaceChildren(...NAV.map((n) => item(...n)), ...(store.admin ? [item("admin", "管理")] : []));
  $("me").textContent = store.name;
}

// Also run by links to the page that is already open, which cause no hashchange.
function closeSheets() {
  closeMv();
  closeNowPlaying();
}

addEventListener("hashchange", render);
$("me").onclick = closeSheets;
store.addEventListener("change", () => {
  for (const el of document.querySelectorAll("[data-like]")) el.setAttribute("aria-pressed", store.likes.has(el.getAttribute("data-like")));
  if (["playlist", "library"].includes(parts()[0])) render();
});

// ---- Player bar --------------------------------------------------------

for (const name of ["shuffle", "queue"]) $(name).append(icon(name));
$("play").onclick = () => player.toggle();
$("next").onclick = () => player.next();
$("prev").onclick = () => player.previous();
$("mode").onclick = () => player.cycleRepeat();
$("shuffle").onclick = () => player.toggleShuffle();
$("queue").onclick = () => {
  closeNowPlaying();
  location.hash = "#/queue";
};
$("like").append(icon("heart"));
$("like").onclick = () => player.current && attempt(() => store.toggleLike("track", player.current.key, player.current));
$("volume").value = audio.volume;
$("volume").oninput = (e) => setVolume(Number(e.target.value));

player.addEventListener("track", () => {
  const t = player.shown ?? { title: "曲を選んでください", artist: "" };
  $("title").textContent = t.title;
  $("artist").replaceChildren(t.artist, ...(t.app || t.apple ? [h("span.from", null, t.app ?? "Apple Music")] : []));
  const art = cover(t.art, player.shown ? t.title : " ");
  art.id = "art";
  $("art").replaceWith(art);
  $("like").setAttribute("data-like", `track:${t.key}`);
  $("like").setAttribute("aria-pressed", store.liked("track", t.key));
  document.title = player.shown ? `${t.title} / ${t.artist}` : "AME Music";
  showProgress();
  markPlaying();
});

player.addEventListener("state", () => {
  document.body.classList.toggle("paused", player.paused);
  document.body.classList.toggle("idle", !player.shown);
  document.body.classList.toggle("remote", Boolean(player.remote ?? player.current?.apple));
  document.body.classList.toggle("foreign", !player.ours);
  $("seek").disabled = player.remote?.canSeek === false;
  $("mode").setAttribute("aria-pressed", player.repeat !== REPEAT.off);
  $("mode").classList.toggle("one", player.repeat === REPEAT.one);
  $("mode").title = ["リピートなし", "全曲リピート", "1曲リピート"][player.repeat];
  $("shuffle").setAttribute("aria-pressed", player.shuffle);
  if (parts()[0] === "queue") render();
  const name = player.paused ? "play" : "pause";
  if ($("play").firstElementChild?.classList.contains(name)) return; // replacing the icon replays its pop animation
  $("play").replaceChildren(icon(name));
});

const showDone = () => $("seek").style.setProperty("--done", `${($("seek").value / player.duration) * 100 || 0}%`);
function showProgress() {
  $("dur").textContent = fmtTime(player.duration);
  $("cur").textContent = fmtTime(player.time);
  if ($("seek").matches(":active")) return;
  $("seek").max = player.duration;
  $("seek").value = player.time;
  showDone();
}
for (const type of ["loadedmetadata", "timeupdate"]) audio.addEventListener(type, showProgress);
setInterval(() => player.remote && showProgress(), 500); // other apps report changes, not the passing time
audio.addEventListener("error", async () => {
  if (!player.current) return;
  // <audio> hides the reason; an expired session is the one the user can fix.
  await api("me").then(() => toast(`「${player.current?.title}」を再生できませんでした`), (err) => toast(err.message));
});
$("seek").oninput = (e) => {
  if (!player.remote) audio.currentTime = Number(e.target.value);
  showDone();
};
$("seek").onchange = (e) => player.remote?.seek(Number(e.target.value)); // once per drag: each one is a message to the other app

addEventListener("keydown", (e) => {
  if (!ready || e.ctrlKey || e.metaKey || e.altKey || e.target.closest("input, select, dialog, [popover]")) return;
  if (e.target.id === "video" && e.key !== "Escape") return; // it has its own keys
  const run = {
    " ": () => !e.target.closest("button, a") && player.toggle(),
    "/": () => (location.hash = "#/search"),
    n: () => player.next(),
    p: () => player.previous(),
    l: () => $("lyrics-btn").click(),
    v: () => $("np-view").hidden || $("viz-btn").click(),
    ArrowRight: () => player.seek((player.remote ?? { time: player.media.currentTime }).time + 5),
    ArrowLeft: () => player.seek((player.remote ?? { time: player.media.currentTime }).time - 5),
    Escape: () => ($("mv-view").hidden ? closeNowPlaying() : closeMv()),
  }[e.key];
  if (run && run() !== false) e.preventDefault();
});

// ---- Session -----------------------------------------------------------

function showLogin() {
  ready = false;
  shown = null;
  closeMv(false);
  player.stop();
  closeNowPlaying();
  api("auth/methods").then(({ github }) => ($("login-github").hidden = !github), () => {});
  $("view").replaceChildren();
  document.body.classList.add("signed-out");
}

async function enter() {
  await Promise.all([loadCatalog(), store.load()]);
  ready = true;
  document.body.classList.remove("signed-out");
  render();
  if (phone) await (await import("./phone.js")).start();
}

let mode = "login";
function setMode(next) {
  mode = next;
  const joining = mode === "signup";
  $("login-title").textContent = joining ? "アカウントを作る" : "ログイン";
  $("login-submit").textContent = joining ? "アカウントを作る" : "ログイン";
  $("login-github").replaceChildren(icon("github"), joining ? "GitHubでアカウントを作る" : "GitHubでログイン");
  $("login-switch").textContent = joining ? "ログインに戻る" : "アカウントを作る";
  $("invite-field").hidden = !joining;
  $("login").elements.invite.required = joining;
  $("login").elements.password.autocomplete = joining ? "new-password" : "current-password";
  $("login-error").textContent = "";
}
$("login-switch").onclick = () => setMode(mode === "login" ? "signup" : "login");
$("login-github").onclick = () => {
  const { invite } = $("login").elements;
  if (!invite.reportValidity()) return;
  $("login-error").textContent = "";
  goToGithub(mode === "signup" ? invite.value : "").catch((err) => ($("login-error").textContent = err.message));
};
$("login").onsubmit = async (e) => {
  e.preventDefault();
  const form = e.target;
  $("login-submit").disabled = true;
  $("login-error").textContent = "";
  try {
    await signIn(mode, Object.fromEntries(new FormData(form)));
    form.reset();
    setMode("login");
    await enter();
  } catch (err) {
    $("login-error").textContent = err.message;
  }
  $("login-submit").disabled = false;
};

store.addEventListener("signed-out", showLogin);
player.emit("state");
setMode("login");

// Outcome of a trip to GitHub, see functions/api/auth/github.js.
const outcome = new URLSearchParams(location.search).get("github");
const notice = {
  invite: "このGitHubアカウントはまだ登録されていません。招待コードを入れて、もう一度GitHubのボタンを押してください",
  denied: "GitHubでの許可がキャンセルされました",
  failed: "GitHubでログインできませんでした。もう一度試してください",
  taken: "そのGitHubアカウントは別のアカウントと連携済みです",
  linked: "GitHubと連携しました",
}[outcome];
if (outcome) history.replaceState(null, "", `/${location.hash}`);

enter().then(() => notice && toast(notice), (err) => {
  showLogin();
  if (outcome === "invite") setMode("signup");
  $("login-error").textContent = notice ?? (err.message === "ログインしてください" ? "" : err.message);
});
