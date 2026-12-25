import { toast } from "./dom.js";

/** Calls the API; throws an Error with a message that can be shown to the user. */
export async function api(path, method = "GET", data) {
  let res;
  try {
    res = await fetch(`/api/${path}`, {
      method,
      ...(data instanceof FormData || data instanceof Blob ? { body: data } : data && { body: JSON.stringify(data), headers: { "content-type": "application/json" } }),
    });
  } catch {
    throw new Error("サーバーに接続できません。通信状況を確認してください");
  }
  const json = await res.json().catch(() => null);
  if (res.status === 401 && !path.startsWith("auth/")) store.dispatchEvent(new Event("signed-out"));
  if (!res.ok || !json) throw new Error(json?.error ?? `サーバーエラー（${res.status}）`);
  return json;
}

/** Runs an action from a click handler and shows its error, if any. */
export const attempt = (action) => action().catch((err) => toast(err.message));

// Stretches the password in the browser; the server never sees it and only stores a hash of this.
export async function stretch(name, password) {
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey("raw", enc.encode(password.normalize("NFKC")), "PBKDF2", false, ["deriveBits"]);
  const salt = enc.encode(`ame-music:${name.normalize("NFKC").toLowerCase()}`);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 600_000 }, base, 256);
  return Array.from(new Uint8Array(bits), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function signIn(action, { name, password, invite }) {
  await api(`auth/${action}`, "POST", { name, secret: await stretch(name, password), invite });
}

/** Leaves for GitHub, which sends the browser back signed in, or connected when already signed in. */
export async function goToGithub(invite) {
  location.href = (await api("auth/github", "POST", { invite })).url;
}

/** The signed-in member's data. Emits "change" after edits and "signed-out" when the session ends. */
class Store extends EventTarget {
  name = "";
  share = true;
  github = false;
  admin = false;
  likes = new Set(); // "kind:id"
  playlists = [];
  outside = {}; // what was brought over from Apple Music and Spotify, see import.js

  async load() {
    const me = await api("me");
    Object.assign(this, me, { likes: new Set(me.likes.map((l) => `${l.kind}:${l.id}`)) });
  }

  changed() {
    this.dispatchEvent(new Event("change"));
  }

  liked = (kind, id) => this.likes.has(`${kind}:${id}`);

  /** Liked ids of one kind, newest first. */
  likedIds = (kind) => [...this.likes].filter((l) => l.startsWith(`${kind}:`)).map((l) => l.slice(kind.length + 1));

  /** Tells the server about a song from Apple Music before something refers to its key. Emits "kept". */
  async keep(song) {
    if (!song?.apple || song.kept) return;
    const { apple, title, artist, album, duration, art } = song;
    await api("songs", "POST", { apple, title, artist, album, duration, art });
    song.kept = true;
    this.dispatchEvent(Object.assign(new Event("kept"), { song }));
  }

  async toggleLike(kind, id, song) {
    await this.keep(song);
    const entry = `${kind}:${id}`;
    const on = !this.likes.has(entry);
    await api("likes", "POST", { kind, id, on });
    this.likes = new Set(on ? [entry, ...this.likes] : [...this.likes].filter((l) => l !== entry));
    this.changed();
  }

  playlist = (id) => this.playlists.find((p) => p.id === id);

  async createPlaylist(name, tracks = []) {
    const { id } = await api("playlists", "POST", { name, tracks });
    this.playlists = [{ id, name, tracks, shared: false, mine: true, owner: this.name }, ...this.playlists];
    this.changed();
    return id;
  }

  async editPlaylist(id, patch) {
    await api(`playlists/${id}`, "PATCH", patch);
    Object.assign(this.playlist(id), patch);
    this.changed();
  }

  async deletePlaylist(id) {
    await api(`playlists/${id}`, "DELETE");
    this.playlists = this.playlists.filter((p) => p.id !== id);
    this.changed();
  }

  async setShare(share) {
    await api("me", "PATCH", { share });
    this.share = share;
    this.changed();
  }
}
export const store = new Store();
