// Lyrics editor of the admin page: gives each line its time while the song plays, by hand or automatically.
import { cover, h, icon, toast } from "./dom.js";
import { activeTime, align, stamp, toLines, toLrc } from "./lyrics.js";
import { objectUrl, player, save, saved } from "./player.js";
import { findLyrics, isTimed } from "./services.js";
import { api, attempt } from "./store.js";
import { ask, button, cat, link, reload } from "./views.js";
import { fmtTime } from "./wasm.js";

// Whisper was trained on subtitles, and hears their credits in intros.
const CREDITS = /^(作詞|作曲|編曲|字幕|翻訳)|ご視聴ありがとう|チャンネル登録/;

/** Finds or makes timed lyrics: { lrc, from }. `known`: the words, when they are already here and only miss their times. */
export async function generate(t, known = "") {
  const found = known ? null : await findLyrics(t).catch(() => null); // LRCLIB may be down; listening still works
  if (found && isTimed(found)) return { lrc: found, from: "lrclib" };
  const heard = (await api("admin/lyrics", "POST", { key: t.key })).filter((s) => s.text && !CREDITS.test(s.text));
  if (!heard.length) throw new Error("歌声が見つかりませんでした。歌のない曲かもしれません");
  const words = toLines(known || found || "").map((l) => l.text).filter((text) => text !== "♪");
  const lines = words.length ? align(words, heard.flatMap((s) => s.words)) : heard.map((s) => ({ time: s.start, text: s.text }));
  return { lrc: toLrc(lines), from: "ai" };
}

export const saveLyrics = (t, { lrc, from }) => api("admin/lyrics", "PUT", { key: t.key, lrc, from });

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5];

export async function lyricsPage(key) {
  const t = cat.byKey.get(key);
  if (!t || t.apple) return null;
  const draft = saved("lyrics-draft", null);
  let lines = toLines(draft?.key === key ? draft.text : t.lrc ? await fetch(objectUrl(t.lrc)).then((r) => (r.ok ? r.text() : "")) : "");
  let at = Math.max(0, lines.findIndex((l) => l.time === null)); // the line that gets the next time
  if (lines.every((l) => l.time !== null)) at = lines.length;
  let changed = draft?.key === key;

  // Its own sound, so the queue and the play counts stay as they are.
  const sound = h("audio", { src: objectUrl(key), preload: "auto" });
  player.media.pause();
  if (player.remote?.playing) player.remote.send("Pause");

  const rows = h("ol.timing");
  const words = h("textarea", { rows: 12, spellcheck: false, "aria-label": "歌詞", placeholder: "歌詞を1行ずつ貼り付けてください" });
  const state = h("p.hint", { role: "status" });
  const clock = h("span.clock", null, "0:00");
  const seek = h("input", { type: "range", min: 0, max: t.duration, step: 0.1, value: 0, "aria-label": "再生位置", oninput: () => (sound.currentTime = Number(seek.value)) });
  const play = h("button.round", { type: "button", onclick: () => toggle() });
  const toggle = () => (sound.paused ? sound.play().catch(() => toast("再生できませんでした")) : sound.pause());

  function edited(change) {
    change();
    changed = true;
    save("lyrics-draft", { key, text: toLrc(lines) }); // survives leaving the page
    show();
  }

  function show() {
    rows.replaceChildren(...lines.map((l, i) => h("li", null,
      h("button.time", { type: "button", disabled: l.time === null, title: "ここから再生", onclick: () => { sound.currentTime = l.time; if (sound.paused) toggle(); } }, l.time === null ? "--:--.--" : stamp(l.time)),
      h("button.text", { type: "button", title: "この行から付け直す", onclick: () => { at = i; mark(true); } }, l.text),
      ...[-0.1, 0.1].map((by) => h("button.round", { type: "button", disabled: l.time === null, title: `${by > 0 ? "+" : "−"}0.1秒`, "aria-label": `${l.text}を0.1秒${by > 0 ? "遅く" : "早く"}`,
        onclick: () => nudge(i, by) }, by > 0 ? "+" : "−")),
      h("button.round", { type: "button", title: "行を消す", "aria-label": `${l.text}を消す`, onclick: () => edited(() => { lines.splice(i, 1); if (i < at) at--; }) }, "×"))));
    words.value = toLrc(lines);
    mark();
  }

  /** Highlights the line being sung and the one that is next to get a time. */
  function mark(follow) {
    const left = lines.filter((l) => l.time === null).length, now = activeTime(lines.filter((l) => l.time !== null), sound.currentTime);
    [...rows.children].forEach((li, i) => {
      li.classList.toggle("next", i === at);
      li.classList.toggle("sung", lines[i].time !== null && lines[i].time === now);
    });
    if (follow) (rows.children[at] ?? rows.lastElementChild)?.scrollIntoView({ block: "center" });
    if (auto.disabled) return; // it says there what it is doing
    const text = !lines.length ? "歌詞がまだありません。「自動で作る」を押すか、歌詞を貼り付けてください。"
      : left ? `あと${left}行。歌い出しに合わせてスペースキーかボタンを押してください。` : "全行に時刻が付きました。再生して確かめてから保存してください。";
    if (state.textContent !== text) state.textContent = text;
  }

  function tap() {
    if (at >= lines.length) return;
    const before = lines[at - 1]?.time ?? 0; // after a step back the song is a moment before the line above
    edited(() => (lines[at++].time = Math.max(before, Math.round(sound.currentTime * 100) / 100)));
    mark(true);
  }
  const rest = () => edited(() => { // the pause mark, so the dots appear there
    lines.splice(at, 0, { time: Math.round(sound.currentTime * 100) / 100, text: "♪" });
    at++;
  });
  function undo() {
    if (!at) return;
    edited(() => { lines[--at].text === "♪" ? lines.splice(at, 1) : (lines[at].time = null); });
    sound.currentTime = Math.max(0, (lines[at - 1]?.time ?? 0) - 1);
    mark(true);
  }
  const nudge = (i, by) => edited(() => (lines[i].time = Math.max(0, Math.round((lines[i].time + by) * 100) / 100)));

  function take(text) {
    edited(() => {
      lines = toLines(text);
      const open = lines.findIndex((l) => l.time === null);
      at = open < 0 ? lines.length : open;
    });
  }

  const auto = button("自動で作る", null, async () => {
    if (lines.some((l) => l.time !== null) && !await ask("いまの時刻を消して、自動で付け直しますか？", "付け直す")) return;
    auto.disabled = true;
    state.textContent = "曲を聞き取っています。30秒ほどかかります…";
    await attempt(async () => {
      const made = await generate(t, lines.map((l) => l.text).join("\n"));
      if (!rows.isConnected) return;
      take(made.lrc);
      toast(made.from === "lrclib" ? "LRCLIBの歌詞が見つかりました" : "聞き取りで時刻を付けました。ずれや聞き間違いを直してください");
    });
    auto.disabled = false;
    mark();
  }, { type: "button" });

  const file = h("input", { type: "file", accept: ".lrc,.txt,text/plain", onchange: () => attempt(async () => {
    if (file.files[0]) take(await file.files[0].text());
    file.value = "";
  }) });

  const keep = button("保存", null, () => attempt(async () => {
    const left = lines.filter((l) => l.time === null).length;
    if (!lines.length) throw new Error("歌詞がまだありません");
    if (left && left < lines.length) throw new Error(`あと${left}行に時刻が付いていません。付け終えるか、行を消してください`);
    lines.sort((a, b) => a.time - b.time);
    keep.disabled = true;
    try {
      await saveLyrics(t, { lrc: toLrc(lines), from: "hand" });
      save("lyrics-draft", null);
      changed = false;
      await reload();
      toast("歌詞を保存しました");
    } finally {
      keep.disabled = false;
    }
  }), { type: "button", className: "btn main" });

  const page = h("div.lyrics-page", null,
    h("div.bar.deck", null, play, clock, seek, h("select", { "aria-label": "速さ", onchange: (e) => (sound.playbackRate = Number(e.target.value)) },
      SPEEDS.map((s) => h("option", { value: s, selected: s === 1 }, `${s}倍`)))),
    h("div.actions.taps", null,
      // On touch, not on release: the finger comes down with the beat.
      h("button.btn.main.tap", { type: "button", onpointerdown: (e) => { if (e.button === 0) tap(); }, onclick: (e) => e.detail === 0 && tap() }, "時刻を付ける"),
      button("間奏 ♪", null, rest, { type: "button" }), button("ひとつ戻す", null, undo, { type: "button" })),
    state, rows,
    h("details", { open: !lines.length }, h("summary", null, "歌詞を貼り付ける、書き直す"), words,
      h("div.actions", null, button("この内容にする", null, () => take(words.value), { type: "button" }))),
    h("div.actions", null, keep, auto, h("label.btn", null, "ファイルを読み込む", file),
      button(".lrcを書き出す", null, () => {
        const a = h("a", { href: URL.createObjectURL(new Blob([toLrc(lines)], { type: "text/plain" })), download: `${t.title.replace(/[\\/:*?"<>|]/g, "_")}.lrc` });
        a.click();
        URL.revokeObjectURL(a.href);
      }, { type: "button" }),
      t.lrcFrom && button("保存した歌詞を消す", null, async () => {
        if (await ask(t.orig.lrc ? "保存した歌詞を消して、元の歌詞に戻しますか？" : "保存した歌詞を消しますか？", "消す")) attempt(async () => {
          await api("admin/lyrics", "DELETE", { key });
          save("lyrics-draft", null);
          await reload();
          toast("歌詞を消しました");
        });
      }, { type: "button" })),
    sound);

  const tick = () => {
    clock.textContent = `${fmtTime(sound.currentTime)} / ${fmtTime(sound.duration || t.duration)}`;
    if (!seek.matches(":active")) seek.value = sound.currentTime;
    seek.style.setProperty("--done", `${(sound.currentTime / (sound.duration || t.duration)) * 100}%`);
    mark();
  };
  for (const type of ["timeupdate", "seeked", "loadedmetadata"]) sound.addEventListener(type, tick);
  const faces = () => {
    play.replaceChildren(icon(sound.paused ? "play" : "pause"));
    play.setAttribute("aria-label", sound.paused ? "再生" : "一時停止");
  };
  for (const type of ["play", "pause"]) sound.addEventListener(type, faces);
  faces();
  show();

  const keys = (e) => {
    if (!page.isConnected) return leave();
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.target.closest("input:not([type=range]), textarea, select, dialog, [popover]")) return;
    const run = { " ": tap, Backspace: undo, k: toggle, m: rest, ArrowLeft: () => (sound.currentTime -= 3), ArrowRight: () => (sound.currentTime += 3),
      ArrowUp: () => at && lines[at - 1].time !== null && nudge(at - 1, -0.1), ArrowDown: () => at && lines[at - 1].time !== null && nudge(at - 1, 0.1) }[e.key];
    if (!run) return;
    e.preventDefault();
    e.stopImmediatePropagation(); // the player's own keys
    run();
  };
  function leave() {
    sound.pause();
    removeEventListener("keydown", keys, true);
    removeEventListener("hashchange", leave);
  }
  addEventListener("keydown", keys, true);
  addEventListener("hashchange", leave);

  return [
    h("p", null, h("a", { href: link("admin", "tracks") }, "← 曲の一覧")),
    h("header.song", null, cover(t.art, t.title, 112), h("div", null, h("h1", null, t.title), h("p.sub", null, t.artist))),
    changed && h("p.hint", null, "保存していない書きかけを開きました。"),
    page,
    h("p.hint.keys", null, "キー操作: スペース 時刻を付ける、Backspace ひとつ戻す、M 間奏、K 再生と停止、←→ 3秒移動、↑↓ 直前の行を0.1秒ずらす"),
  ];
}
