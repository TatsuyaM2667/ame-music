// Admin page: names, album order, pictures, artist profiles and lyrics. Edits are laid over library.json, never written into it.
import { renameArtist, splitArtists } from "./catalog.js";
import { $, artUrl, cover, h, toast } from "./dom.js";
import { objectUrl } from "./player.js";
import { api, attempt, store } from "./store.js";
import { ask, button, cat, empty, link, reload, removeTracks, tabs } from "./views.js";
import { readTags } from "./tags.js";
import { generate, lyricsPage, saveLyrics } from "./timing.js";
import { search as match } from "./wasm.js";
import { lookUp } from "./wiki.js";

const COVER = [112, 512];
const PHOTO = [400];

// ---- Saving ------------------------------------------------------------

/** What to send for a field: null once it is back to what library.json says. */
const differs = (track, field, value) => (value === track.orig[field] ? null : value);

async function saveTracks(edits, renamed) {
  await api("admin/tracks", "PATCH", { edits, renamed });
  await reload();
  toast("保存しました");
}

const undoAll = (tracks) => tracks.map((t) => ({ key: t.key, patch: { title: null, artist: null, album: null, art: null, no: null, year: null } }));
const edited = (t) => ["title", "artist", "album", "art", "no", "year"].some((f) => t[f] !== t.orig[f]);

// ---- Pictures ----------------------------------------------------------

/** Cuts a square out of the middle, makes each size and stores them. Returns the new id. */
async function upload(blob, sizes) {
  const image = await createImageBitmap(blob).catch(() => {
    throw new Error("この画像は読み込めません。JPEG、PNG、WebPを試してください");
  });
  const side = Math.min(image.width, image.height);
  const form = new FormData();
  for (const size of sizes) {
    const canvas = Object.assign(document.createElement("canvas"), { width: size, height: size });
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff"; // JPEG has no transparency
    ctx.fillRect(0, 0, size, size);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, size, size);
    form.set(String(size), await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.86)));
  }
  return (await api("admin/images", "POST", form)).id;
}

async function download(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error("画像を読み込めませんでした");
  return res.blob();
}

/** Lets the user pick a picture from the app, from R2 or from this device. Resolves to its id, or null. */
function choosePicture(sizes) {
  const dialog = $("dialog");
  return new Promise((resolve) => {
    let picked = null;
    const finish = (make) => attempt(async () => {
      note.textContent = "画像を準備しています…";
      try {
        picked = await make();
        dialog.close();
      } finally {
        note.textContent = "";
      }
    });
    const sources = {
      async app() {
        const covers = new Map(); // one entry per picture, named after the first album that has it
        for (const t of cat.tracks) for (const art of [t.art, t.orig.art]) {
          if (art && !covers.has(art)) covers.set(art, t.album === "Unknown" ? t.title : t.album);
        }
        return [...covers].map(([art, name]) => ({
          name, src: artUrl(art, 112),
          // Covers already have the sizes a cover needs; an artist photo is cut anew.
          pick: async () => (sizes === COVER ? art : upload(await download(artUrl(art, 512)), sizes)),
        }));
      },
      r2: async () => (await api("admin/images")).map((key) => ({
        name: key, src: objectUrl(key), pick: async () => upload(await download(objectUrl(key)), sizes),
      })),
    };
    const note = h("p.hint", { role: "status" });
    const results = h("div.pictures");
    const query = h("input", { type: "search", placeholder: "名前でしぼり込む", "aria-label": "名前でしぼり込む" });
    let items = [];
    const fill = () => {
      const found = match(items, (i) => i.name, query.value);
      results.replaceChildren(...found.map((i) => h("button", { type: "button", title: i.name, onclick: () => finish(i.pick) },
        h("img", { loading: "lazy", alt: "", src: i.src }), h("small", null, i.name))));
      if (!found.length) results.replaceChildren(h("p.hint", null, "画像が見つかりません。"));
    };
    const show = (source) => attempt(async () => {
      for (const b of dialog.querySelectorAll("[data-source]")) b.setAttribute("aria-pressed", b.getAttribute("data-source") === source);
      results.replaceChildren(h("p.hint", null, "読み込んでいます…"));
      items = await sources[source]();
      fill();
    });
    query.oninput = fill;
    const file = h("input", { type: "file", accept: "image/*", onchange: () => file.files[0] && finish(() => upload(file.files[0], sizes)) });
    dialog.replaceChildren(h("div.picker", null,
      h("h2", null, "画像を選ぶ"),
      h("div.actions", null,
        h("button.btn", { type: "button", "data-source": "app", onclick: () => show("app") }, "アプリ内のジャケット"),
        h("button.btn", { type: "button", "data-source": "r2", onclick: () => show("r2") }, "R2の画像"),
        h("label.btn", null, "この端末から選ぶ", file)),
      query, note, results,
      h("div.actions", null, h("button.btn", { type: "button", onclick: () => dialog.close() }, "キャンセル"))));
    dialog.classList.add("big");
    dialog.onclose = () => {
      dialog.classList.remove("big");
      dialog.replaceChildren(); // stops loading the pictures
      resolve(picked);
    };
    dialog.showModal();
    show("app");
  });
}

/** Preview with a button. `value()` gives the chosen id, null for the original, or undefined when untouched. */
function pictureField(label, current, original, name, sizes) {
  const size = sizes.at(-1);
  let chosen;
  const preview = h("div.preview");
  const show = (art) => preview.replaceChildren(cover(art, name, size, "art"));
  show(current);
  const el = h("div.picture", null, preview, h("div", null, h("b", null, label), h("div.actions", null,
    button("画像を変える", null, () => attempt(async () => {
      const id = await choosePicture(sizes);
      if (id) show((chosen = id));
    }), { type: "button" }),
    current !== original && button("元の画像に戻す", null, () => show(((chosen = null), original)), { type: "button" }))));
  return { el, value: () => chosen };
}

// ---- Forms -------------------------------------------------------------

const field = (label, name, value, props) => h("label", null, label, h("input", { name, value: value ?? "", autocomplete: "off", ...props }));

function form(submit, ...children) {
  const save = h("button.btn.main", null, "保存");
  return h("form.form", { onsubmit: async (e) => {
    e.preventDefault();
    save.disabled = true;
    await attempt(() => submit(Object.fromEntries(new FormData(e.target))));
    save.disabled = false;
  } }, children, h("div.actions", null, save));
}

const undoButton = (question, run) => button("元に戻す", null, async () => {
  if (await ask(question, "元に戻す")) attempt(run);
}, { type: "button" });

const yearOf = (text) => (text.trim() ? Number(text) : null);
const back = (tab, label) => h("p", null, h("a", { href: link("admin", tab) }, `← ${label}の一覧`));

const remove = (tracks, what, tab) => attempt(async () => {
  if (await removeTracks(tracks, what)) location.replace(link("admin", tab));
});

/** Page of a song that was taken out of the library while its file stayed, which deleting did at first. */
function removedTrack(t) {
  return [
    back("tracks", "曲"),
    h("h1", null, t.title),
    h("p.hint", null, `${t.artist}。この曲はどの画面にも出ませんが、ファイルはR2に残っています。`),
    h("div.actions", null,
      button("元に戻す", null, () => attempt(() => saveTracks([{ key: t.key, patch: { removed: null } }])), { className: "btn main" }),
      button("ファイルも削除", null, () => remove([t], `「${t.title}」`, "tracks"))),
  ];
}

function editTrack(key) {
  const gone = cat.removed.find((x) => x.key === key);
  if (gone) return removedTrack(gone);
  const t = cat.byKey.get(key);
  if (!t) return null;
  const art = pictureField("ジャケット", t.art, t.orig.art, t.title, COVER);
  return [
    back("tracks", "曲"),
    h("h1", null, t.title),
    form((v) => {
      const patch = { year: yearOf(v.year) };
      for (const f of ["title", "artist"]) patch[f] = differs(t, f, v[f].trim());
      patch.album = differs(t, "album", v.album.trim() || "Unknown");
      if (art.value() !== undefined) patch.art = art.value() === t.orig.art ? null : art.value();
      return saveTracks([{ key, patch }]);
    },
    art.el,
    field("曲名", "title", t.title, { required: true, maxLength: 300 }),
    field("アーティスト（複数は「, 」で区切る）", "artist", t.artist, { required: true, maxLength: 300 }),
    field("アルバム（空にするとアルバムなし）", "album", t.album === "Unknown" ? "" : t.album, { maxLength: 300 }),
    field("発売年", "year", t.year, { type: "number", min: 1000, max: 9999 })),
    h("p.hint", null, `ファイル: ${key}`),
    h("div.actions", null, h("a.btn", { href: link("admin", "lyrics", key) }, t.lrc ? "歌詞を編集" : "歌詞を付ける")),
    edited(t) && undoButton("この曲の変更をすべて元に戻しますか？", () => saveTracks(undoAll([t]))),
    button("この曲を削除", null, () => remove([t], `「${t.title}」`, "tracks")),
  ];
}

function editAlbum(name) {
  const a = cat.albums.get(name);
  if (!a) return null;
  const original = a.tracks.find((t) => t.orig.art)?.orig.art ?? null;
  const art = pictureField("ジャケット（全曲に反映）", a.art, original, a.name, COVER);
  const move = (li, by) => {
    const to = by < 0 ? li.previousElementSibling : li.nextElementSibling;
    if (to) by < 0 ? to.before(li) : to.after(li);
  };
  let dragged = null;
  const row = (t) => {
    const arrow = (label, by) => h("button.round", { type: "button", "aria-label": `${t.title}を${label}`, title: label, onclick: (e) => {
      move(li, by);
      e.currentTarget.focus(); // moving the row drops the focus
    } }, by < 0 ? "↑" : "↓");
    const li = h("li", { "data-track": t.key },
      h("span.grip", { draggable: true, title: "ドラッグで並べ替え", ondragstart: (e) => {
        dragged = li;
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", ""); // Firefox needs some data
        e.dataTransfer.setDragImage(li, 10, 10);
      }, ondragend: () => (dragged = null) }, "⠿"),
      h("input", { value: t.title, required: true, maxLength: 300, "aria-label": `${t.title}の曲名` }),
      arrow("上へ", -1), arrow("下へ", 1));
    li.ondragover = (e) => {
      if (!dragged) return;
      e.preventDefault();
      if (dragged === li) return;
      const box = li.getBoundingClientRect();
      e.clientY < box.top + box.height / 2 ? li.before(dragged) : li.after(dragged);
    };
    return li;
  };
  const list = h("ol.order", null, a.tracks.map(row));
  return [
    back("albums", "アルバム"),
    h("h1", null, a.name),
    form(async (v) => {
      const rows = [...list.children].map((li) => ({ t: cat.byKey.get(li.getAttribute("data-track")), title: li.querySelector("input").value.trim() }));
      const moved = rows.some(({ t }, i) => t !== a.tracks[i]);
      const album = v.name.trim();
      const edits = rows.map(({ t, title }, i) => ({ key: t.key, patch: {
        title: differs(t, "title", title), album: differs(t, "album", album), year: yearOf(v.year),
        ...(moved && { no: i + 1 }),
        ...(art.value() !== undefined && { art: art.value() === t.orig.art ? null : art.value() }),
      } }));
      const from = a.name;
      if (album !== from) history.replaceState(null, "", link("admin", "album", album));
      await saveTracks(edits, album !== from ? { kind: "album", from, to: album } : undefined).catch((err) => {
        history.replaceState(null, "", link("admin", "album", from));
        throw err;
      });
    },
    art.el,
    field("アルバム名（ほかのアルバムと同じ名前にすると1つにまとまる）", "name", a.name, { required: true, maxLength: 300 }),
    field("発売年（アーティストのページで新しい順に並ぶ）", "year", a.year, { type: "number", min: 1000, max: 9999 }),
    h("div", null, h("b", null, "曲順と曲名"), list)),
    a.tracks.some(edited) && undoButton("このアルバムの全曲の変更を元に戻しますか？曲名やアーティスト名の変更も戻ります。", async () => {
      const to = a.tracks[0].orig.album;
      if (to !== a.name) history.replaceState(null, "", link("admin", "album", to));
      await saveTracks(undoAll(a.tracks), to !== a.name ? { kind: "album", from: a.name, to } : undefined);
    }),
    button(`${a.tracks.length}曲すべてを削除`, null, () => remove(a.tracks, `「${a.name}」の${a.tracks.length}曲`, "albums")),
  ];
}

async function editArtist(name) {
  const a = cat.artists.get(name);
  if (!a) return null;
  const auto = await lookUp(name).catch(() => null) ?? {};
  const now = { ...auto, ...a.edit };
  const photo = pictureField("写真", a.image, a.photo, a.name, PHOTO);
  const fields = ["bio", "since", "origin", "genres", "site"];
  const save = async (edit, to = name) => {
    if (to !== name) {
      if (splitArtists(to)[0] !== to) throw new Error("アーティスト名に「,」「、」「/」「feat.」は使えません");
      // The library's photo belongs to the old name, so it moves along as an edit, unless it is the new name's own.
      if (edit.photo === undefined && a.image && !cat.artists.get(to)?.image) edit.photo = a.image === cat.photos[to] ? null : a.image;
      await api("admin/tracks", "PATCH", {
        edits: a.tracks.map((t) => ({ key: t.key, patch: { artist: differs(t, "artist", renameArtist(t.artist, name, to)) } })),
        renamed: { kind: "artist", from: name, to },
      });
      history.replaceState(null, "", link("admin", "artist", to));
    }
    await api("admin/artist", "PATCH", { name: to, edit });
    await reload();
    toast("保存しました");
  };
  return [
    back("artists", "アーティスト"),
    h("h1", null, a.name),
    h("p.hint", null, auto.source ? ["紹介文は", h("a", { href: auto.source, target: "_blank", rel: "noopener" }, "Wikipedia"), "から自動で入ります。書き換えた項目だけが置き換わります。"]
      : "Wikipediaに記事が見つからないか、いまは取得できません。ここで紹介を書けます。"),
    form((v) => save({
      // Only what was changed here. A textarea sends line breaks as CRLF.
      ...Object.fromEntries(fields.map((f) => [f, v[f].replaceAll("\r\n", "\n").trim()])
        .filter(([f, x]) => x !== (now[f] ?? "")).map(([f, x]) => [f, x === (auto[f] ?? "") ? null : x])),
      ...(photo.value() !== undefined && { photo: photo.value() }),
    }, v.name.trim()),
    photo.el,
    field(`アーティスト名（${a.tracks.length}曲に反映。ほかのアーティストと同じ名前にすると1つにまとまる）`, "name", a.name, { required: true, maxLength: 200 }),
    h("label", null, "紹介文", h("textarea", { name: "bio", rows: 9, maxLength: 5000, value: now.bio ?? "" })),
    field("活動開始", "since", now.since, { maxLength: 100 }),
    field("出身", "origin", now.origin, { maxLength: 100 }),
    field("ジャンル", "genres", now.genres, { maxLength: 200 }),
    field("公式サイト", "site", now.site, { type: "url", maxLength: 500, placeholder: "https://" })),
    Object.keys(a.edit).length > 0 && undoButton("写真を含むすべての項目を、自動の内容に戻しますか？", () =>
      save(Object.fromEntries([...fields, "photo"].map((f) => [f, null])))),
  ];
}

// ---- Adding songs ------------------------------------------------------

const MAX = 100e6; // what Cloudflare accepts in one request
const stem = (name) => name.replace(/\.[^.]+$/, "");
const typeOf = (name) => name.split(".").pop().toLowerCase();

/** Length in seconds; fails for files this browser cannot play. */
const lengthOf = (src) => new Promise((resolve, reject) => {
  const probe = new Audio();
  probe.onloadedmetadata = () => (Number.isFinite(probe.duration) && probe.duration > 0 ? resolve(probe.duration) : probe.onerror());
  probe.onerror = () => reject(new Error("このファイルは再生できない形式です"));
  probe.src = src;
});

// Kept while other pages are open, so choosing files is not lost.
const waiting = h("ol.adding");
const drop = h("div.drop");
const summary = h("p.hint", { role: "status" });
const addAll = h("button.btn.main", null, "追加する");
const adding = h("form.form", { hidden: true, onsubmit: (e) => { e.preventDefault(); send(); } }, waiting, summary, h("div.actions", null, addAll));
const rows = new Map(); // li -> { file, tags, duration, url, key }
let sending = false;

function count() {
  adding.hidden = !rows.size;
  if (!sending) summary.textContent = `${rows.size}曲を追加します。`;
}

function discard(li) {
  const { url, art } = rows.get(li);
  for (const u of [url, art]) if (u) URL.revokeObjectURL(u);
  rows.delete(li);
  li.remove();
  count();
}

async function choose(files) {
  const lyrics = new Map([...files].filter((f) => typeOf(f.name) === "lrc").map((f) => [stem(f.name), f]));
  for (const file of files) {
    const type = typeOf(file.name);
    if (type === "lrc") continue;
    if (!["mp3", "m4a", "flac", "ogg", "opus", "wav"].includes(type)) {
      toast(`「${file.name}」は追加できません。MP3、M4A、FLAC、OGG、WAVを選んでください`);
      continue;
    }
    if (file.size > MAX) {
      toast(`「${file.name}」は100MBを超えるため追加できません`);
      continue;
    }
    const url = URL.createObjectURL(file);
    const [tags, duration] = await Promise.all([readTags(file), lengthOf(url).catch((err) => (toast(`${file.name}: ${err.message}`), null))]);
    if (!duration) {
      URL.revokeObjectURL(url);
      continue;
    }
    if (lyrics.has(stem(file.name))) tags.lrc = await lyrics.get(stem(file.name)).text();
    const art = tags.picture && URL.createObjectURL(tags.picture);
    const title = tags.title ?? stem(file.name);
    const note = h("p.hint", { role: "status" });
    const input = (label, name, value, required) => h("label", null, label, h("input", { name, value: value ?? "", required, maxLength: 300, autocomplete: "off" }));
    const li = h("li", null, cover(art ?? cat.albums.get(tags.album)?.art, title, 112), h("div.fields", null,
      input("曲名", "title", title, true), input("アーティスト", "artist", tags.artist), input("アルバム", "album", tags.album), note),
    h("button.round", { type: "button", title: "追加しない", "aria-label": `${title}を追加しない`, onclick: () => sending || discard(li) }, "×"));
    if (cat.tracks.some((t) => t.title === title && t.artist === tags.artist)) note.textContent = "同じ曲名とアーティストの曲がもうあります。";
    else if (tags.lrc) note.textContent = "歌詞も追加します。";
    rows.set(li, { file, tags, duration, url, art, type, note });
    waiting.append(li);
    count();
  }
}

async function sendOne(li) {
  const row = rows.get(li);
  const v = Object.fromEntries([...li.querySelectorAll("input")].map((i) => [i.name, i.value.trim()]));
  const { no, year, lrc, picture } = row.tags;
  const album = v.album || "Unknown";
  row.id ??= picture ? await upload(picture, COVER).catch(() => null) : null; // a cover that cannot be read is no reason to refuse the song
  row.key ??= (await api(`admin/songs?type=${row.type}`, "PUT", row.file)).key; // kept, so trying again does not send it twice
  await api("admin/songs", "POST", { key: row.key, duration: row.duration, title: v.title, artist: v.artist || "Unknown", album, no, year,
    lrc: lrc?.slice(0, 200_000), art: row.id ?? cat.albums.get(album)?.art ?? undefined });
}

async function send() {
  if (sending) return;
  sending = addAll.disabled = true;
  const all = [...rows.keys()];
  let done = 0;
  for (const [i, li] of all.entries()) {
    summary.textContent = `送っています（${i + 1}/${all.length}）…`;
    try {
      await sendOne(li);
      discard(li);
      done++;
    } catch (err) {
      rows.get(li).note.textContent = `追加できませんでした。${err.message}`;
    }
  }
  sending = addAll.disabled = false;
  count();
  if (done) await attempt(reload);
  toast(done === all.length ? `${done}曲を追加しました` : `${done}曲を追加しました。${all.length - done}曲は追加できませんでした`);
}

const picker = h("input", { type: "file", multiple: true, accept: "audio/*,.mp3,.m4a,.flac,.ogg,.opus,.wav,.lrc", onchange: () => {
  attempt(() => choose([...picker.files])).finally(() => (picker.value = "")); // the same file can be chosen again
} });
drop.append(h("p", null, "ここに曲のファイルをドロップ"), h("label.btn", null, "ファイルを選ぶ", picker),
  h("p.hint", null, "MP3、M4A、FLAC、OGG、WAV。曲名やジャケットはファイルから読み取ります。同じ名前の .lrc を一緒に選ぶと歌詞も付きます。"));
drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("over"); };
drop.ondragleave = () => drop.classList.remove("over");
drop.ondrop = (e) => {
  e.preventDefault();
  drop.classList.remove("over");
  attempt(() => choose([...e.dataTransfer.files]));
};

// ---- Storage -----------------------------------------------------------

const FREE = 10e9; // what R2 stores without charge
const amount = (bytes) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)}GB` : `${Math.round(bytes / 1e6)}MB`);
const used = h("span", null, "R2の使用量を調べています…");
const level = h("i");
const usage = h("div.usage", null, used, h("div", { ariaHidden: "true" }, level));

async function measure() {
  try {
    const { bytes } = await api("admin/storage");
    const left = FREE - bytes;
    used.textContent = `R2の使用量 ${amount(bytes)}（無料枠10GB、${left < 0 ? `${amount(-left)}超過` : `残り${amount(left)}`}）`;
    level.style.width = `${Math.min(100, (bytes / FREE) * 100)}%`;
  } catch {
    used.textContent = "R2の使用量を取得できません。自動でもう一度試します";
  }
}
setInterval(() => usage.isConnected && !document.hidden && measure(), 5000);

// ---- Lists -------------------------------------------------------------

const untidy = (t) => !t.art || t.album === "Unknown" || t.artists.length === 0 || t.artists.includes("Unknown") || /\.(mp3|m4a|flac|wav)$/i.test(t.title);

const LISTS = {
  tracks: { label: "曲", editor: "track", items: () => [...cat.tracks, ...cat.removed],
    text: (t) => `${t.title} ${t.artist} ${t.album}`, id: (t) => t.key, art: (t) => t.art, name: (t) => t.title,
    sub: (t) => `${t.artist}${t.album === "Unknown" ? "" : `、${t.album}`}`,
    filters: { all: ["すべて", (t) => !t.removed], untidy: ["情報が足りない曲", (t) => !t.removed && untidy(t)], edited: ["変更した曲", (t) => !t.removed && edited(t)],
      nolyrics: ["歌詞がない曲", (t) => !t.removed && !t.lrc], heard: ["自動で歌詞を付けた曲（確認待ち）", (t) => !t.removed && ["ai", "lrclib"].includes(t.lrcFrom)],
      uploaded: ["追加した曲", (t) => !t.removed && t.uploaded], removed: ["ファイルが残っている削除済みの曲", (t) => t.removed] } },
  albums: { label: "アルバム", editor: "album", items: () => [...cat.albums.values()],
    text: (a) => `${a.name} ${a.artist}`, id: (a) => a.name, art: (a) => a.art, name: (a) => a.name, sub: (a) => `${a.artist}、${a.tracks.length}曲`,
    filters: { all: ["すべて", () => true], edited: ["変更したアルバム", (a) => a.tracks.some(edited)], noart: ["ジャケットなし", (a) => !a.art] } },
  artists: { label: "アーティスト", editor: "artist", items: () => [...cat.artists.values()],
    text: (a) => a.name, id: (a) => a.name, art: (a) => a.image, name: (a) => a.name, sub: (a) => `${a.tracks.length}曲`,
    filters: { all: ["すべて", () => true], nophoto: ["写真なし", (a) => !a.image] } },
};
const byLyrics = (filter) => ["nolyrics", "heard"].includes(filter);

// ---- Lyrics for many songs at once ---------------------------------------

let making = false;
const progress = h("p.hint", { role: "status" });

/** One after the other, also while other pages are open. Songs that fail stay in the list. */
async function makeAll(tracks) {
  making = true;
  let done = 0, reason = "";
  for (const [i, t] of tracks.entries()) {
    if (!making) break;
    progress.textContent = `${i + 1}/${tracks.length} 「${t.title}」の歌詞を作っています…`;
    try {
      await saveLyrics(t, await generate(t));
      done++;
    } catch (err) {
      reason = err.message;
      if (/無料枠|ログイン/.test(reason)) break; // the rest would fail too
    }
  }
  making = false;
  progress.textContent = `${done}曲に歌詞を付けました。${reason ? `付けられなかった曲があります。${reason}` : "「確認待ち」の一覧から確かめられます。"}`;
  await attempt(reload);
}

const kept = {}; // search text and filter of each list, for coming back from an editor

export function admin(tab = "tracks", id) {
  if (!store.admin) return [empty("管理者だけが使えるページです。")];
  if (id !== undefined) return { track: editTrack, lyrics: lyricsPage, album: editAlbum, artist: editArtist }[tab]?.(id) ?? null;
  const heading = [h("h1", null, "管理"), tabs([...Object.entries(LISTS).map(([k, l]) => [l.label, `#/admin/${k}`]), ["曲を追加", "#/admin/add"]], `#/admin/${tab}`), usage];
  measure();
  if (tab === "add") return [...heading, drop, adding];
  const list = LISTS[tab];
  if (!list) return null;
  const state = (kept[tab] ??= { query: "", filter: "all" });
  const results = h("div");
  const fill = () => {
    const found = match(list.items().filter(list.filters[state.filter][1]), list.text, state.query);
    const songs = tab === "tracks" && byLyrics(state.filter);
    results.replaceChildren(h("p.hint", null, `${found.length}件`), ...(tab === "tracks" && state.filter === "nolyrics" ? [
      h("p.hint", null, "曲を押すと、再生しながら手で時刻を付けられます。自動では、LRCLIBにある歌詞を探し、なければ曲を聞き取って作ります（無料枠で1日におよそ200分ぶん）。"),
      h("div.actions", null, making ? button("止める", null, (e) => { making = false; e.currentTarget.disabled = true; })
        : found.length > 0 && button(`${found.length}曲に自動で付ける`, null, () => { makeAll(found); fill(); }, { className: "btn main" })), progress] : []), h("ul.picks", null, found.map((x) =>
      h("li", null, h("a", { href: link("admin", songs ? "lyrics" : list.editor, list.id(x)) }, cover(list.art(x), list.name(x), tab === "artists" ? 400 : 112),
        h("span.txt", null, h("span.name", null, list.name(x)), h("span.sub", null, list.sub(x))))))));
  };
  fill();
  return [
    ...heading,
    h("div.bar.form", null,
      h("input", { type: "search", value: state.query, placeholder: `${list.label}を探す`, "aria-label": `${list.label}を探す`, oninput: (e) => { state.query = e.target.value; fill(); } }),
      h("select", { "aria-label": "しぼり込み", onchange: (e) => { state.filter = e.target.value; fill(); } },
        Object.entries(list.filters).map(([k, [label]]) => h("option", { value: k, selected: k === state.filter }, label)))),
    results,
  ];
}
