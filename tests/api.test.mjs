import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import test, { beforeEach } from "node:test";
import * as guard from "../functions/api/_middleware.js";
import * as media from "../functions/api/[[path]].js";
import * as auth from "../functions/api/auth/[action].js";
import * as github from "../functions/api/auth/github.js";
import * as adminGuard from "../functions/api/admin/_middleware.js";
import * as adminArtist from "../functions/api/admin/artist.js";
import * as adminImages from "../functions/api/admin/images.js";
import * as adminLyrics from "../functions/api/admin/lyrics.js";
import * as adminSongs from "../functions/api/admin/songs.js";
import * as adminStorage from "../functions/api/admin/storage.js";
import * as adminTracks from "../functions/api/admin/tracks.js";
import * as edits from "../functions/api/edits.js";
import * as art from "../functions/art/u/[file].js";
import * as apiKey from "../functions/api/key.js";
import * as rest from "../functions/rest/[method].js";
import * as likes from "../functions/api/likes.js";
import * as me from "../functions/api/me.js";
import * as playlists from "../functions/api/playlists/[[id]].js";
import * as months from "../functions/api/months.js";
import * as outside from "../functions/api/outside.js";
import * as plays from "../functions/api/plays.js";
import * as ranking from "../functions/api/ranking.js";
import * as songs from "../functions/api/songs.js";
import { stretch } from "../public/store.js";
import { resetSql } from "../scripts/reset_password.mjs";

// Minimal D1 stand-in over SQLite, so the real SQL and schema are exercised.
function d1() {
  const db = new DatabaseSync(":memory:");
  const dir = new URL("../migrations/", import.meta.url);
  for (const file of readdirSync(dir).sort()) db.exec(readFileSync(new URL(file, dir), "utf8"));
  const prepare = (sql, args = []) => ({
    bind: (...a) => prepare(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  });
  return { raw: db, prepare, batch: (list) => Promise.all(list.map((s) => s.all())) };
}

let env;
beforeEach(() => {
  env = { DB: d1(), INVITE_CODE: "rain", MUSIC: { get: async () => null } };
});

async function call(method, path, { body, cookie, origin = "https://x" } = {}) {
  const url = new URL(path, "https://x");
  const [, , head, tail] = url.pathname.split("/");
  const [mod, params] = {
    auth: tail === "github" ? [github, {}] : [auth, { action: tail }], me: [me, {}], likes: [likes, {}], outside: [outside, {}], plays: [plays, {}], ranking: [ranking, {}],
    edits: [edits, {}], months: [months, {}], key: [apiKey, {}], songs: [songs, {}], admin: [{ artist: adminArtist, images: adminImages, lyrics: adminLyrics, songs: adminSongs, storage: adminStorage, tracks: adminTracks }[tail], {}],
    playlists: [playlists, { id: tail && [tail] }],
  }[head] ?? [media, {}];
  const request = new Request(url, { method, body: body instanceof FormData || body instanceof Blob ? body : body && JSON.stringify(body), headers: { origin, ...(cookie && { cookie }) } });
  const data = {};
  const handle = () => mod[`onRequest${method[0]}${method.slice(1).toLowerCase()}`]({ request, env, params, data });
  const next = head === "admin" ? () => adminGuard.onRequest({ data, next: handle }) : handle;
  const res = await guard.onRequest({ request, env, data, next });
  const type = res.headers.get("content-type") ?? "";
  return { status: res.status, data: type.includes("json") ? await res.json() : null, cookie: res.headers.getSetCookie().at(-1)?.split(";")[0], location: res.headers.get("location") };
}

const secret = (c) => c.repeat(64);
const join = async (name, c = "a") => (await call("POST", "/api/auth/signup", { body: { name, secret: secret(c), invite: "rain" } })).cookie;

test("music and personal data need a session", async () => {
  for (const p of ["/api/library", "/api/audio?key=a", "/api/me", "/api/plays?who=all", "/api/ranking"]) {
    assert.equal((await call("GET", p)).status, 401, p);
  }
  assert.equal((await call("GET", "/api/audio?key=a", { cookie: await join("ame") })).status, 404); // past the guard
});

test("sign up needs the invite code and a free name; login checks the password", async () => {
  const signup = (body) => call("POST", "/api/auth/signup", { body: { name: "ame", secret: secret("a"), invite: "rain", ...body } });
  assert.equal((await signup({ invite: "no" })).status, 403);
  assert.equal((await signup({ name: "<b>" })).status, 400);
  assert.equal((await signup()).status, 200);
  assert.equal((await signup({ name: "AME" })).status, 409);
  const login = (c) => call("POST", "/api/auth/login", { body: { name: "Ame", secret: secret(c) } });
  assert.equal((await login("b")).status, 401);
  const { cookie } = await login("a");
  assert.equal((await call("GET", "/api/me", { cookie })).data.name, "ame");
  await call("POST", "/api/auth/logout", { cookie });
  assert.equal((await call("GET", "/api/me", { cookie })).status, 401);
  env.INVITE_CODE = undefined;
  assert.equal((await signup({ name: "other", invite: undefined })).status, 403);
});

test("repeated failures are blocked; other sites cannot post", async () => {
  await join("ame");
  for (let i = 0; i < 20; i++) await call("POST", "/api/auth/login", { body: { name: "ame", secret: secret("b") } });
  assert.equal((await call("POST", "/api/auth/login", { body: { name: "ame", secret: secret("a") } })).status, 429);
  assert.equal((await call("POST", "/api/auth/logout", { origin: "https://evil" })).status, 403);
});

test("a reset password replaces the old one for that account only", async () => {
  await join("Ame");
  await join("other");
  env.DB.raw.exec(await resetSql("ame", "new password"));
  const login = async (name, value) => (await call("POST", "/api/auth/login", { body: { name, secret: value } })).status;
  assert.equal(await login("Ame", secret("a")), 401);
  assert.equal(await login("Ame", await stretch("Ame", "new password")), 200);
  assert.equal(await login("other", secret("a")), 200);
  await assert.rejects(resetSql("a' OR 1=1", "new password"));
  await assert.rejects(resetSql("ame", "short"));
});

test("history and ranking include only members who share", async () => {
  const [a, b] = [await join("aa"), await join("bb")];
  for (const [cookie, key] of [[a, "x"], [a, "x"], [b, "y"]]) assert.equal((await call("POST", "/api/plays", { cookie, body: { key } })).status, 200);
  const all = () => call("GET", "/api/ranking?who=all&days=7", { cookie: a }).then((r) => r.data);
  assert.deepEqual((await all()).tracks, [{ key: "x", n: 2 }, { key: "y", n: 1 }]);
  await call("PATCH", "/api/me", { cookie: b, body: { share: false } });
  assert.deepEqual(await all(), { tracks: [{ key: "x", n: 2 }], listeners: [{ name: "aa", n: 2 }] });
  assert.equal((await call("GET", "/api/plays?who=all", { cookie: b })).data.length, 2);
  assert.deepEqual((await call("GET", "/api/plays", { cookie: b })).data.map((p) => p.key), ["y"]);
});

test("playlists: only the owner edits, others see shared ones; likes toggle", async () => {
  const [a, b] = [await join("aa"), await join("bb")];
  const { id } = (await call("POST", "/api/playlists", { cookie: a, body: { name: " 雨の日 ", tracks: ["x"] } })).data;
  const seen = async (cookie) => (await call("GET", "/api/me", { cookie })).data.playlists;
  assert.equal((await seen(b)).length, 0);
  assert.equal((await call("PATCH", `/api/playlists/${id}`, { cookie: b, body: { name: "z" } })).status, 404);
  assert.equal((await call("DELETE", `/api/playlists/${id}`, { cookie: b })).status, 404);
  await call("PATCH", `/api/playlists/${id}`, { cookie: a, body: { shared: true, tracks: ["x", "y"] } });
  assert.deepEqual(await seen(b), [{ id, name: "雨の日", tracks: ["x", "y"], shared: true, owner: "aa", mine: false }]);
  assert.equal((await call("PATCH", `/api/playlists/${id}`, { cookie: a, body: { tracks: "x" } })).status, 400);
  await call("DELETE", `/api/playlists/${id}`, { cookie: a });
  assert.equal((await seen(a)).length, 0);

  const like = (on) => call("POST", "/api/likes", { cookie: a, body: { kind: "track", id: "x", on } });
  await like(true); await like(true);
  assert.deepEqual((await call("GET", "/api/me", { cookie: a })).data.likes, [{ kind: "track", id: "x" }]);
  await like(false);
  assert.deepEqual((await call("GET", "/api/me", { cookie: a })).data.likes, []);
});

test("GitHub: the first visit needs the invite code, later ones do not, and an account can be connected", async (t) => {
  let who = { id: 7, login: "ame" };
  t.mock.method(globalThis, "fetch", async (url) => Response.json(String(url).includes("access_token") ? { access_token: "t" } : who));
  const start = (invite, cookie) => call("POST", "/api/auth/github", { cookie, body: { invite } });
  assert.equal((await start("rain")).status, 503); // not configured
  const offered = async () => (await call("GET", "/api/auth/methods")).data.github;
  assert.equal(await offered(), false);
  Object.assign(env, { GITHUB_CLIENT_ID: "id", GITHUB_CLIENT_SECRET: "s" });
  assert.equal(await offered(), true);
  const visit = async (invite, session) => {
    const { data, cookie } = await start(invite, session);
    const state = new URL(data.url).searchParams.get("state");
    return call("GET", `/api/auth/github?code=c&state=${state}`, { cookie: [cookie, session].filter(Boolean).join("; ") });
  };
  const name = async (cookie) => (await call("GET", "/api/me", { cookie })).data.name;

  assert.equal((await start("no")).status, 403);
  assert.equal((await visit("")).location, "/?github=invite");
  const forged = `__Host-github=${"a".repeat(64)}.no`;
  assert.equal((await call("GET", `/api/auth/github?code=c&state=${"a".repeat(64)}`, { cookie: forged })).location, "/?github=invite");
  assert.equal((await call("GET", "/api/auth/github?code=c&state=b", { cookie: forged })).location, "/?github=failed");
  assert.equal((await call("GET", "/api/auth/github?code=c&state=")).location, "/?github=failed");

  const joined = await visit("rain");
  assert.equal(joined.location, "/");
  assert.equal(await name(joined.cookie), "ame");
  assert.equal((await call("POST", "/api/auth/login", { body: { name: "ame", secret: secret("a") } })).status, 401);
  who = { id: 7, login: "renamed" };
  assert.equal(await name((await visit("")).cookie), "ame");
  who = { id: 8, login: "ame" };
  assert.match(await name((await visit("rain")).cookie), /^ame-[0-9a-f]{6}$/);

  const other = await join("other");
  assert.equal((await visit("", other)).location, "/?github=taken");
  who = { id: 9, login: "x" };
  assert.equal((await visit("", other)).location, "/?github=linked");
  assert.equal(await name((await visit("")).cookie), "other");
});

test("admin: only administrators edit; edits merge, undo, and rename liked albums", async () => {
  const [a, b] = [await join("aa"), await join("bb")];
  const save = (cookie, edits, renamed) => call("PATCH", "/api/admin/tracks", { cookie, body: { edits, renamed } });
  assert.equal((await save(a, [{ key: "x", patch: { title: "T" } }])).status, 403);
  assert.equal((await call("PATCH", "/api/admin/tracks", { body: { edits: [] } })).status, 401);
  env.DB.raw.exec("UPDATE users SET admin = 1 WHERE name = 'aa'");
  const seen = async () => (await call("GET", "/api/edits", { cookie: b })).data;

  assert.equal((await save(a, [{ key: "x", patch: { title: "T", no: 2 } }, { key: "y", patch: { album: "New" } }])).status, 200);
  await save(a, [{ key: "x", patch: { no: null, year: 2020 } }, { key: "y", patch: { album: null } }]);
  assert.deepEqual((await seen()).tracks, { x: { title: "T", year: 2020 } });
  for (const patch of [{ title: " " }, { no: 1.5 }, { art: "../x" }, { other: 1 }, { year: "2020" }]) {
    assert.equal((await save(a, [{ key: "x", patch }])).status, 400, JSON.stringify(patch));
  }
  await call("POST", "/api/likes", { cookie: b, body: { kind: "album", id: "Old", on: true } });
  await save(a, [{ key: "x", patch: { album: "New" } }], { kind: "album", from: "Old", to: "New" });
  assert.deepEqual((await call("GET", "/api/me", { cookie: b })).data.likes, [{ kind: "album", id: "New" }]);
});

test("artist profiles: edits merge, go back to automatic, and links must be web links", async () => {
  const cookie = await join("aa");
  env.DB.raw.exec("UPDATE users SET admin = 1");
  const edit = async (e) => (await call("PATCH", "/api/admin/artist", { cookie, body: { name: "Eve", edit: e } })).status;
  const seen = async () => (await call("GET", "/api/edits", { cookie })).data.artists;
  assert.equal(await edit({ bio: "mine", photo: "u/0123456789abcdef" }), 200);
  assert.equal(await edit({ site: "javascript:alert(1)" }), 400);
  assert.equal(await edit({ site: "https://example.com/", bio: null }), 200);
  assert.deepEqual(await seen(), { Eve: { photo: "u/0123456789abcdef", site: "https://example.com/" } });
});

test("renaming an artist moves the likes and the profile", async () => {
  const cookie = await join("aa");
  env.DB.raw.exec("UPDATE users SET admin = 1");
  await call("POST", "/api/likes", { cookie, body: { kind: "artist", id: "Old", on: true } });
  await call("PATCH", "/api/admin/artist", { cookie, body: { name: "Old", edit: { bio: "b", photo: "artist-0123456789abcdef" } } });
  const rename = (from, to, kind = "artist") => call("PATCH", "/api/admin/tracks", { cookie, body: { edits: [{ key: "x", patch: { artist: to } }], renamed: { kind, from, to } } });
  assert.equal((await rename("Old", "New", "track")).status, 400);
  assert.equal((await rename("Old", "New")).status, 200);
  assert.deepEqual((await call("GET", "/api/me", { cookie })).data.likes, [{ kind: "artist", id: "New" }]);
  await call("PATCH", "/api/admin/artist", { cookie, body: { name: "Other", edit: { bio: "o" } } });
  await rename("Other", "New");
  assert.deepEqual((await call("GET", "/api/edits", { cookie })).data, {
    tracks: { x: { artist: "New" } }, artists: { New: { bio: "b", photo: "artist-0123456789abcdef" } }, songs: [],
  });
});

test("pictures: listed from the bucket, only JPEGs are stored, and they are served without a session", async () => {
  const cookie = await join("aa");
  env.DB.raw.exec("UPDATE users SET admin = 1");
  const files = new Map([["a.mp3", 1], ["b.JPG", 1], ["ame-music/art/x-512.jpg", 1]]);
  env.MUSIC = {
    list: async ({ cursor }) => (cursor ? { objects: [{ key: "c.webp" }], truncated: false } : { objects: [...files.keys()].map((key) => ({ key })), truncated: true, cursor: "2" }),
    put: async (key, bytes) => files.set(key, bytes),
    get: async (key) => (files.has(key) ? { body: files.get(key) } : null),
  };
  assert.deepEqual((await call("GET", "/api/admin/images", { cookie })).data, ["b.JPG", "c.webp"]);
  const send = (bytes) => {
    const body = new FormData();
    body.set("512", new Blob([new Uint8Array(bytes)]));
    return call("POST", "/api/admin/images", { cookie, body });
  };
  assert.equal((await send([60, 115, 118, 103])).status, 400);
  const { id } = (await send([0xff, 0xd8, 1])).data;
  assert.match(id, /^u\/[0-9a-f]{16}$/);
  assert.equal((await art.onRequestGet({ env, params: { file: `${id.slice(2)}-512.jpg` } })).status, 200);
  assert.equal((await art.onRequestGet({ env, params: { file: "../library.json" } })).status, 404);
});

test("songs: added with their file, and deleted with everything that belongs to them", async () => {
  const cookie = await join("aa");
  const library = { tracks: [{ key: "old.mp3", lrc: "old.lrc", mv: "both.mp4" }, { key: "stays.mp3", lrc: null, mv: "both.mp4" }] };
  const files = new Map(["old.mp3", "old.lrc", "both.mp4", "stays.mp3", "library.json"].map((k) => [k, 1]));
  env.MUSIC = {
    get: async () => ({ json: async () => library }), list: async () => ({ objects: [...files.keys()].map((key) => ({ key, size: 10 })), truncated: false }),
    put: async (key, body, options) => files.set(key, options?.httpMetadata.contentType), head: async (key) => files.get(key) ?? null,
    delete: async (keys) => keys.forEach((k) => files.delete(k)),
  };
  const songs = (method, query = "", body) => call(method, `/api/admin/songs${query}`, { cookie, body });
  const file = new Blob(["sound"]);
  assert.equal((await songs("PUT", "?type=mp3", file)).status, 403); // members cannot add
  env.DB.raw.exec("UPDATE users SET admin = 1");
  assert.equal((await songs("PUT", "?type=html", file)).status, 400);
  const { key } = (await songs("PUT", "?type=mp3", file)).data;
  assert.match(key, /^ame-music\/songs\/[0-9a-f]{32}\.mp3$/);
  assert.equal(files.get(key), "audio/mpeg");

  const song = { key, title: "T", artist: "A", album: "Unknown", duration: 12.5, year: 2020, lrc: "[00:01.00]la" };
  for (const bad of [{ title: "" }, { duration: null }, { duration: -1 }, { key: "old.mp3" }, { removed: true }, { mv: "x" }, { art: "../x" }]) {
    assert.equal((await songs("POST", "", { ...song, ...bad })).status, 400, JSON.stringify(bad));
  }
  assert.equal((await songs("POST", "", { ...song, key: key.replace(/[0-9a-f]{32}/, "0".repeat(32)) })).status, 404);
  assert.equal((await songs("POST", "", song)).status, 200);
  const listed = async () => (await call("GET", "/api/edits", { cookie })).data;
  const [added] = (await listed()).songs;
  const lrc = key.replace("mp3", "lrc");
  assert.ok(added.added > 0);
  assert.deepEqual({ ...added, added: 0 }, { key, title: "T", artist: "A", album: "Unknown", duration: 12.5, year: 2020, art: null, lrc, added: 0 });

  const wipe = (...keys) => songs("DELETE", "", { keys });
  const edit = (k, removed) => call("PATCH", "/api/admin/tracks", { cookie, body: { edits: [{ key: k, patch: { removed } }] } });
  const stored = async () => (await call("GET", "/api/admin/storage", { cookie })).data.bytes;
  const covers = ["u/aaaaaaaaaaaaaaaa", "u/bbbbbbbbbbbbbbbb"]; // the second is also an artist's photo
  for (const id of covers) files.set(`ame-music/art/${id.slice(2)}-512.jpg`, 1);
  const patch = (k, change) => call("PATCH", "/api/admin/tracks", { cookie, body: { edits: [{ key: k, patch: change }] } });
  await patch(key, { art: covers[0] });
  await patch("old.mp3", { art: covers[1], removed: true });
  await call("PATCH", "/api/admin/artist", { cookie, body: { name: "A", edit: { photo: covers[1] } } });
  await call("POST", "/api/likes", { cookie, body: { kind: "track", id: "old.mp3", on: true } });
  assert.equal(await stored(), 90);

  for (const [keys, status] of [[["library.json"], 404], [["both.mp4"], 404], [[], 404], [[1], 400]]) assert.equal((await wipe(...keys)).status, status, JSON.stringify(keys));
  assert.equal(files.size, 9);
  const working = env.MUSIC.delete;
  env.MUSIC.delete = async () => { throw new Error("R2 is down"); };
  await assert.rejects(wipe(key));
  env.MUSIC.delete = working;
  assert.equal((await listed()).songs.length, 1); // still there, to try again
  assert.equal((await wipe(key, "old.mp3")).status, 200);
  assert.deepEqual([...files.keys()], ["both.mp4", "stays.mp3", "library.json", "ame-music/art/bbbbbbbbbbbbbbbb-512.jpg"]);
  assert.equal(await stored(), 40);
  assert.deepEqual(await listed(), { tracks: { "old.mp3": { gone: true } }, artists: { A: { photo: covers[1] } }, songs: [] });
  assert.deepEqual((await call("GET", "/api/me", { cookie })).data.likes, []);
  await patch("old.mp3", { removed: null });
  assert.deepEqual((await listed()).tracks, { "old.mp3": { gone: true } }); // nothing brings it back
});

test("months: each member's own most played songs, by the date in Japan", async () => {
  const cookie = await join("aa");
  await join("bb");
  const play = (user, key, at) => env.DB.raw.prepare("INSERT INTO plays VALUES (?, ?, ?)").run(user, key, Date.parse(at));
  play(1, "a", "2026-11-30T14:59:00Z");
  play(1, "b", "2026-11-30T15:00:00Z"); // already December in Japan
  play(1, "c", "2026-12-05T00:00:00Z");
  play(1, "c", "2026-12-06T00:00:00Z");
  play(2, "x", "2026-12-06T00:00:00Z");
  for (let i = 0; i < 60; i++) play(1, `o${i}`, "2026-10-10T00:00:00Z");
  const { data } = await call("GET", "/api/months", { cookie });
  assert.deepEqual(data.slice(0, 3), [{ month: "2026-12", key: "c", n: 2 }, { month: "2026-12", key: "b", n: 1 }, { month: "2026-11", key: "a", n: 1 }]);
  assert.equal(data.length, 53); // 50 a month at most
});

test("songs from Apple Music: any member can have one remembered, but only with plain names and Apple's covers", async () => {
  const cookie = await join("aa");
  const song = { apple: "1528119630", title: "T", artist: "A", album: "", duration: 213, art: "https://is1-ssl.mzstatic.com/image/thumb/a/512x512bb.jpg" };
  const send = (change) => call("POST", "/api/songs", { cookie, body: { ...song, ...change } });
  for (const bad of [{ apple: "../x" }, { apple: 1528119630 }, { apple: undefined }, { title: " " }, { artist: 1 }, { duration: "1" }, { art: "https://evil.example/a.jpg" }, { art: "javascript:1" }, { album: "x".repeat(301) }]) {
    assert.equal((await send(bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await send({})).status, 200);
  assert.equal((await send({ title: "other", art: null })).status, 200); // the first names stay
  const [kept, ...more] = (await call("GET", "/api/edits", { cookie })).data.songs;
  assert.equal(more.length, 0);
  assert.deepEqual({ ...kept, added: 0 }, { key: "apple:1528119630", ...song, added: 0 });
});

/** R2 with a library of two songs, one of them with lyrics. `files`: key -> text. */
function bucket() {
  const library = { tracks: [
    { key: "a b/歌.mp3", title: "歌", artist: "A, B", album: "X", duration: 61.4, added: 1, art: "0123456789abcdef", lrc: "歌.lrc", no: 2 },
    { key: "two.mp3", title: "Two & <2>", artist: "B", album: "Unknown", duration: 10, added: 2, art: null, lrc: null },
  ], artists: {} };
  const files = new Map([["library.json", JSON.stringify(library)], ["a b/歌.mp3", "SOUND"], ["two.mp3", "SOUND"], ["歌.lrc", "[00:01.50]ら\n[00:20.00]♪"], ["secret.txt", "S"]]);
  const get = async (key, o) => {
    if (!files.has(key)) return null;
    if (o?.onlyIf?.etagDoesNotMatch === "e") return { etag: "e" };
    const text = files.get(key), range = /bytes=(\d+)-(\d+)/.exec(o?.range?.get?.("range") ?? "");
    return { etag: "e", httpEtag: '"e"', size: text.length, body: range ? text.slice(+range[1], +range[2] + 1) : text, range: range ? { offset: +range[1], length: range[2] - range[1] + 1 } : undefined,
      json: async () => JSON.parse(text), text: async () => text, writeHttpMetadata() {} };
  };
  env.MUSIC = { get, head: async (key) => files.get(key) ?? null, put: async (key, text) => files.set(key, text), delete: async (keys) => keys.forEach((k) => files.delete(k)) };
  return files;
}

test("lyrics: saved beside the library, replaced, heard by the model, taken back, and deleted with the song", async () => {
  const files = bucket(), cookie = await join("aa");
  const lyrics = (method, body) => call(method, "/api/admin/lyrics", { cookie, body });
  const song = { key: "a b/歌.mp3", lrc: "[00:01.00]new", from: "hand" };
  assert.equal((await lyrics("PUT", song)).status, 403);
  env.DB.raw.exec("UPDATE users SET admin = 1");
  for (const bad of [{ key: "library.json" }, { key: "none.mp3" }, { lrc: " " }, { lrc: 1 }, { from: "x" }]) assert.ok((await lyrics("PUT", { ...song, ...bad })).status >= 400, JSON.stringify(bad));
  const first = (await lyrics("PUT", song)).data.lrc;
  assert.match(first, /^ame-music\/lyrics\/[0-9a-f]{32}\.lrc$/);
  const second = (await lyrics("PUT", { ...song, lrc: "[00:02.00]newer", from: "ai" })).data.lrc;
  assert.deepEqual([files.has(first), files.get(second)], [false, "[00:02.00]newer"]);
  assert.deepEqual((await call("GET", "/api/edits", { cookie })).data.tracks[song.key], { lrc: second, lrcFrom: "ai" });
  assert.equal((await lyrics("DELETE", { key: song.key })).status, 200);
  assert.deepEqual([files.has(second), files.has("歌.lrc"), (await call("GET", "/api/edits", { cookie })).data.tracks], [false, true, {}]);

  env.AI = { run: async (_, { audio }) => ({ segments: [{ start: 1, text: ` ${audio.body} `, words: [{ word: "ら", start: 1, end: 2 }] }] }) };
  assert.deepEqual((await lyrics("POST", { key: "two.mp3" })).data, [{ start: 1, text: "SOUND", words: [[1, "ら"]] }]);
  env.AI = { run: async () => { throw new Error("4006: you have used up your daily free allocation of 10,000 neurons"); } };
  assert.match((await lyrics("POST", { key: "two.mp3" })).data.error, /無料枠/);

  const { lrc } = (await lyrics("PUT", { ...song, key: "two.mp3" })).data;
  await call("DELETE", "/api/admin/songs", { cookie, body: { keys: ["two.mp3"] } });
  assert.deepEqual([files.has(lrc), files.has("two.mp3"), files.has("歌.lrc")], [false, false, true]);
});

test("Subsonic API: only with a member's key, only songs, in JSON and XML", async () => {
  bucket();
  const cookie = await join("Ame");
  const ask = async (method, query, init) => {
    const res = await rest.onRequest({ request: new Request(`https://x/rest/${method}?${query}`, init), env, params: { method } });
    return res.headers.get("content-type")?.includes("json") ? (await res.json())["subsonic-response"] : res;
  };
  const code = async (query) => (await ask("ping.view", `f=json&${query}`)).error?.code;
  assert.equal(await code("u=ame&p="), 40); // no key made yet: an empty password must not match
  assert.equal((await call("GET", "/api/key", { cookie })).data.key, null);
  const { key } = (await call("POST", "/api/key", { cookie })).data;
  assert.match(key, /^[0-9a-f]{32}$/);
  const token = (k, s = "salt12") => `u=AME&s=${s}&t=${createHash("md5").update(k + s).digest("hex")}`;
  assert.deepEqual([await code(token(key)), await code(`apiKey=${key}`), await code(`u=ame&p=enc:${Buffer.from(key).toString("hex")}`)], [undefined, undefined, undefined]);
  assert.deepEqual([await code(token("x")), await code("apiKey=x"), await code(""), await code(`u=ame&apiKey=${key}`)], [40, 44, 10, 43]);

  const auth = `f=json&apiKey=${key}`;
  const all = (await ask("search3", `${auth}&query=%22%22`)).searchResult3;
  assert.deepEqual([all.song.map((s) => s.title), all.album.map((a) => [a.name, a.songCount, a.duration]), all.artist.map((a) => a.name)], [["歌", "Two & <2>"], [["X", 1, 61]], ["A", "B"]]);
  const [song, two] = all.song;
  assert.match(song.id, /^[\w-]+$/);
  assert.deepEqual([song.albumId, song.track, song.suffix, two.albumId], [all.album[0].id, 2, "mp3", undefined]);
  assert.deepEqual((await ask("getAlbum", `${auth}&id=${song.albumId}`)).album.song.map((s) => s.id), [song.id]);
  assert.equal((await ask("getArtists", auth)).artists.index[0].artist[0].name, "A");
  assert.deepEqual((await ask("getLyricsBySongId", `${auth}&id=${song.id}`)).lyricsList.structuredLyrics[0].line, [{ start: 1500, value: "ら" }]);

  env.DB.raw.exec("INSERT INTO track_edits (key, data) VALUES ('two.mp3', '{\"title\":\"Renamed\"}')");
  assert.equal((await ask("getSong", `${auth}&id=${two.id}`)).song.title, "Renamed"); // the kept catalog is not older than the edits
  env.DB.raw.exec("DELETE FROM track_edits");

  const part = await ask("stream", `${auth}&id=${song.id}`, { headers: { range: "bytes=1-3" } });
  assert.deepEqual([part.status, await part.text(), part.headers.get("content-range")], [206, "OUN", "bytes 1-3/5"]);
  for (const id of ["secret.txt", `so-${Buffer.from("secret.txt").toString("base64url")}`, ""]) assert.equal((await ask("stream", `${auth}&id=${id}`)).error.code, 70);
  assert.equal((await ask("getCoverArt", `${auth}&id=${song.coverArt}&size=100`)).headers.get("location"), "https://x/art/0123456789abcdef-112.jpg");
  assert.equal((await ask("getCoverArt", `${auth}&id=../x`)).error.code, 70);

  await ask("star", `${auth}&id=${song.id}&albumId=${song.albumId}`);
  await ask("scrobble", `${auth}&id=${song.id}&submission=false`);
  await ask("scrobble", `${auth}&id=${song.id}`);
  assert.deepEqual([(await ask("getStarred2", auth)).starred2.song.length, (await ask("getAlbumList2", `${auth}&type=recent`)).albumList2.album.length, (await call("GET", "/api/plays", { cookie })).data.length], [1, 1, 1]);

  const made = (await ask("createPlaylist", "", { method: "POST", body: new URLSearchParams([["f", "json"], ["apiKey", key], ["name", "P"], ["songId", song.id], ["songId", two.id]]) })).playlist;
  assert.deepEqual([made.songCount, made.owner, made.entry[1].title], [2, "Ame", "Two & <2>"]);
  await ask("updatePlaylist", `${auth}&playlistId=${made.id}&songIndexToRemove=0&public=true`);
  const other = (await call("POST", "/api/key", { cookie: await join("bb") })).data.key;
  assert.equal((await ask("getPlaylist", `f=json&apiKey=${other}&id=${made.id}`)).playlist.songCount, 1);
  assert.equal((await ask("deletePlaylist", `f=json&apiKey=${other}&id=${made.id}`)).error.code, 70); // somebody else's
  assert.equal((await ask("deletePlaylist", `${auth}&id=${made.id}`)).status, "ok");

  const xml = await (await ask("getSong", `apiKey=${key}&id=${two.id}`)).text();
  assert.match(xml, /^<\?xml .*<subsonic-response xmlns="http:\/\/subsonic.org\/restapi" status="ok".*<song [^>]*title="Two &#38; &#60;2&#62;"/);
  assert.equal((await ask("getOpenSubsonicExtensions", "f=json")).status, "ok"); // must work without a login
  await call("DELETE", "/api/key", { cookie });
  assert.equal(await code(`apiKey=${key}`), 44);
});

test("what is brought over: favourites in their order, a private profile, songs kept once", async () => {
  const cookie = await join("ame"), other = await join("ume", "b"), at = Date.now();
  const song = (apple) => ({ apple, title: "Lemon", artist: "米津玄師", album: "Lemon", duration: 255, art: null });
  const put = (body) => call("PUT", "/api/outside", { cookie, body: { source: "apple", at, ...body } });
  await call("POST", "/api/likes", { cookie, body: { kind: "track", id: "own.mp3", on: true } });
  const profile = { recent: [["apple:2", null], ["own.mp3", at - 5]], artists: [["米津玄師", 3]], seen: ["apple:1", "apple:2"] };
  assert.equal((await put({ songs: [song("1"), song("2")], likes: ["apple:1", "apple:2", "own.mp3"] })).status, 200);
  assert.equal((await put({ songs: [song("2")], likes: ["apple:2"], skip: 200, profile })).status, 200);
  const mine = (await call("GET", "/api/me", { cookie })).data;
  assert.deepEqual(mine.likes.filter((l) => l.id.startsWith("apple")).map((l) => l.id), ["apple:1", "apple:2"]); // as in the other service
  assert.equal(mine.likes.length, 3);
  assert.deepEqual(mine.outside.apple, { at, ...profile });
  assert.equal((await call("GET", "/api/edits", { cookie })).data.songs.length, 2);
  const others = (await call("GET", "/api/me", { cookie: other })).data;
  assert.deepEqual([others.likes, others.outside], [[], {}]);
  assert.equal((await call("GET", "/api/plays?who=all", { cookie: other })).data.length, 0);
  for (const bad of [{ source: "x" }, { at: "1" }, { skip: -1 }, { likes: [1] }, { likes: "abc" }, { songs: [{ apple: "x" }] }, { songs: "abc" }, { likes: Array(201).fill("a") }, { profile: {} }, { profile: { ...profile, recent: [["a", "b"]] } }, { profile: { ...profile, artists: [["a", -1]] } }]) {
    assert.equal((await put(bad)).status, 400, JSON.stringify(bad).slice(0, 60));
  }
  await call("DELETE", "/api/outside", { cookie });
  const after = (await call("GET", "/api/me", { cookie })).data;
  assert.deepEqual([after.outside, after.likes.length], [{}, 3]);
});
