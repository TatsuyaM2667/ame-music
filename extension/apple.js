// Plays songs in Apple Music's web player through the MusicKit object of its page. It never looks at the login.
// Runs inside that page, in the browser add-on and in the phone app. Reports and commands travel as window messages.
(() => {
  const kit = () => {
    try { return globalThis.MusicKit?.getInstance(); } catch { return null; } // still loading
  };
  const SOUNDING = [2, 6, 8, 9], OVER = [5, 10]; // MusicKit.PlaybackStates: playing, seeking, waiting, stalled; ended, completed

  let own = {}; // the song the app asked for last: its id, and the id it got here
  let opening = "";
  let error = null; // why the song that was asked for does not play
  let track = ""; // stays when a song is over, although MusicKit forgets it then

  function read() {
    const m = kit(), item = m?.nowPlayingItem;
    if (!m) return null;
    if (item) track = item.id === own.as ? own.id : item.id;
    return {
      title: item?.title ?? "", artist: item?.artistName ?? "", album: item?.albumName ?? "",
      art: item?.artworkURL?.replace("{w}x{h}", "512x512") ?? "",
      playing: SOUNDING.includes(m.playbackState), ended: OVER.includes(m.playbackState),
      position: document.getElementById("apple-music-player")?.currentTime ?? m.currentPlaybackTime, // MusicKit counts whole seconds
      duration: m.currentPlaybackDuration, canSeek: true, track,
      signedOut: !m.isAuthorized, clicked: navigator.userActivation?.hasBeenActive ?? true, error,
    };
  }

  let told = "", expected = 0;
  function report() {
    const state = read();
    if (!state) return;
    const { position, ...rest } = state, text = JSON.stringify(rest), now = Date.now() / 1000;
    if (text === told && Math.abs(position - (rest.playing ? now - expected : expected)) < 1) return;
    told = text;
    expected = rest.playing ? now - position : position;
    postMessage({ ameReport: state }, location.origin);
  }

  function failed(e) {
    if (e?.name === "AbortError") return; // another song took its place
    error = { id: opening || own.id, reason: String(e?.reason ?? e?.name ?? e), text: String(e?.message ?? "").split("\n")[0].slice(0, 200), at: Date.now() };
    report();
  }

  async function open(id) {
    const m = kit();
    if (!m || opening === id || !/^\d{1,20}$/.test(id)) return;
    if (own.id === id && m.nowPlayingItem?.id === own.as && !OVER.includes(m.playbackState)) return m.play();
    opening = id;
    error = null;
    try {
      m.autoplayEnabled = false; // or it goes on with songs of its own choice
      m.repeatMode = 0;
      await m.setQueue({ song: id });
      if (opening !== id) return; // another song was asked for meanwhile
      own = { id, as: m.queue.items[0]?.id };
      await m.play();
    } catch (e) {
      failed(e);
    } finally {
      if (opening === id) opening = "";
    }
  }

  // ---- What the member likes and hears here, when the app asks for it -------

  const song = ({ id, attributes: a }) => ({
    apple: String(a.playParams?.catalogId ?? id), title: a.name, artist: a.artistName, album: a.albumName ?? "", duration: (a.durationInMillis ?? 0) / 1000,
    art: a.artwork?.url?.replace("{w}x{h}", "512x512") ?? null,
  });
  const get = async (path, params) => {
    if (path.startsWith("/v1/me/") && !kit().isAuthorized) throw new Error("Apple Musicにログインしてください");
    return (await kit().api.music(path, params)).data;
  };
  const songs = (page) => page.data.filter((s) => s.attributes).map(song).filter((s) => /^\d+$/.test(s.apple)); // own uploads have no such number

  /** Id of the playlist that Apple fills with the member's favourites, or null. */
  async function favouritesList() {
    for (let offset = 0; ; offset += 100) {
      const page = await get("/v1/me/library/playlists", { limit: 100, offset, "extend[library-playlists]": "tags" });
      const hit = page.data.find((p) => p.attributes?.tags?.includes("favorited"));
      if (hit || !page.next) return hit?.id ?? null;
    }
  }

  // Nothing but these questions is answered, and none changes anything.
  let favourites;
  const answers = {
    async favourites(offset) {
      if (offset === "0") favourites = await favouritesList();
      if (!favourites) return { songs: [], more: false };
      const page = await get(`/v1/me/library/playlists/${favourites}/tracks`, { limit: 100, offset: Number(offset) });
      return { songs: songs(page), more: Boolean(page.next) };
    },
    async recent(offset) {
      const page = await get("/v1/me/recent/played/tracks", { limit: 30, offset: Number(offset), types: "songs,library-songs" });
      return { songs: songs(page), more: Boolean(page.next) };
    },
    async often() {
      return { artists: (await get("/v1/me/history/heavy-rotation", { limit: 10 })).data.map((r) => r.attributes?.artistName).filter(Boolean) };
    },
    async match(text) {
      const page = await get(`/v1/catalog/${kit().storefrontId}/search`, { term: decodeURIComponent(text), types: "songs", limit: 5 });
      return { songs: songs(page.results?.songs ?? { data: [] }) };
    },
  };
  async function answer(ask) {
    const [kind, text] = ask.split(":");
    if (!Object.hasOwn(answers, kind)) return;
    const found = await answers[kind](text).catch((e) => ({ error: String(e?.message ?? e).split("\n")[0].slice(0, 200) }));
    postMessage({ ameReport: { answer: { ask, ...found } } }, location.origin);
  }

  const run = {
    Open: (_, id) => open(id), Ask: (_, what) => answer(what),
    Play: () => (OVER.includes(kit().playbackState) && own.id ? open(own.id) : kit().play()),
    Pause: () => kit().pause(),
    PlayPause: () => (read().playing ? run.Pause() : run.Play()),
    Next: () => kit().skipToNextItem(), Previous: () => kit().skipToPreviousItem(),
    SetPosition: (value) => kit().seekToTime(value / 1e6),
  };
  addEventListener("message", ({ source, data }) => {
    if (source !== window || typeof data?.ameCommand !== "string") return;
    const [command, value, text] = data.ameCommand.split(" ");
    if (Object.hasOwn(run, command) && kit()) Promise.resolve(run[command](Number(value), text)).catch(console.warn).finally(report);
  });

  const start = setInterval(() => {
    const m = kit();
    if (!m) return;
    clearInterval(start);
    for (const event of ["playbackStateDidChange", "nowPlayingItemDidChange", "authorizationStatusDidChange"]) m.addEventListener(event, report);
    m.addEventListener("mediaPlaybackError", failed); // the licence of a song is refused after play() has returned
    setInterval(report, 500); // jumps in the song, and a report for an app that has just started
    report();
  }, 200);
})();
