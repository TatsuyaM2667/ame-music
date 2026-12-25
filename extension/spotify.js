// Reads and presses the buttons of Spotify's web player. It never looks at the login.
const part = (id, root = document) => root?.querySelector(`[data-testid="${id}"]`);
const bar = () => part("playback-progressbar")?.querySelector("input[type=range]"); // milliseconds
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const plain = (text) => text.normalize("NFKC").toLowerCase().replace(/\s/g, "");

async function until(look, ms) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(100)) {
    const found = look();
    if (found) return found;
  }
  return null;
}

// ---- What is playing -----------------------------------------------------

let opened = {}; // the song the app asked for last: id, title, and when its play button was pressed
let found; // the answer to the last search
let seen = { value: -1, title: "", position: 0, at: 0 };

function read() {
  const { metadata, playbackState } = navigator.mediaSession;
  const range = bar(), title = metadata?.title ?? "", now = Date.now() / 1000;
  const playing = playbackState === "none" ? /pause|一時停止/i.test(part("control-button-playpause")?.ariaLabel ?? "") : playbackState === "playing";
  const value = Number(range?.value ?? 0) / 1000;
  // A hidden tab may stop moving the bar, so the clock goes on until the bar moves again.
  const position = value !== seen.value ? value : title !== seen.title ? 0 : seen.position + (playing ? now - seen.at : 0);
  seen = { value, title, position, at: now };
  const ad = playing && range?.disabled; // adverts cannot be skipped
  return {
    title, artist: metadata?.artist ?? "", album: metadata?.album ?? "", art: metadata?.artwork?.at(-1)?.src ?? "",
    playing: Boolean(title) && playing, position, duration: Number(range?.max ?? 0) / 1000, canSeek: !ad,
    track: ad ? "/ad/" : title === opened.title ? `/track/${opened.id}` : `/song/${encodeURIComponent(`${title}/${metadata?.artist}`)}`,
    signedOut: Boolean(part("signup-bar")), clicked: navigator.userActivation?.hasBeenActive ?? true, found,
  };
}

let told = "", expected = 0;
function report() {
  const { position, ...rest } = read();
  const text = JSON.stringify(rest), now = Date.now() / 1000;
  if (text === told && Math.abs(position - (rest.playing ? now - expected : expected)) < 1.5) return;
  told = text;
  expected = rest.playing ? now - position : position;
  browser.runtime.sendMessage({ service: "spotify", ...rest, position });
}
setInterval(report, 500);

// ---- Commands ------------------------------------------------------------

/** Changes the page without loading it again, so the player lives on. */
function go(path) {
  history.pushState(null, "", path);
  dispatchEvent(new PopStateEvent("popstate", { state: null }));
}

function seek(seconds) {
  const range = bar();
  if (!range || range.disabled) return;
  range.value = Math.round(seconds * 1000); // through the content script's own view, so React notices the change
  for (const type of ["input", "change"]) range.dispatchEvent(new Event(type, { bubbles: true }));
}

const press = (id) => part(id)?.click();
function play(on) {
  if (read().playing !== on) press("control-button-playpause");
}

let turn = 0;
async function open(id) {
  if (!/^[0-9A-Za-z]{22}$/.test(id)) return;
  if (opened.id === id && Date.now() - opened.at < 8000) return; // still starting; a second press would pause it
  if (opened.id === id && read().title === opened.title) return play(true);
  const mine = ++turn, old = part("track-page"), there = location.pathname.endsWith(`/track/${id}`);
  if (!there) go(`/track/${id}`);
  const page = await until(() => {
    const now = part("track-page");
    return (there || now !== old) && part("entityTitle", now)?.textContent && part("play-button", part("action-bar-row", now)) && now;
  }, 9000);
  if (!page || mine !== turn) return;
  opened = { id, title: part("entityTitle", page).textContent, at: Date.now() };
  part("play-button", part("action-bar-row", page)).click();
}

/** Looks for a song by its names on the search page. shortcut: the first exact title wins, compare artists if covers turn up. */
let sought; // the app asks again while this one is still looking
async function find(ask) {
  if (sought === ask) return;
  sought = ask;
  const [title, artist] = JSON.parse(decodeURIComponent(ask.slice(1))); // after the "/" that says it is for Spotify
  const mine = ++turn, old = new Set(document.querySelectorAll('a[href*="/track/"]'));
  go(`/search/${encodeURIComponent(`${title} ${artist}`)}`);
  const hit = await until(() => [...document.querySelectorAll('main a[href*="/track/"]')]
    .find((a) => !old.has(a) && plain(a.textContent) === plain(title)), 15000); // slow in a tab that was just opened
  if (mine === turn) found = { ask, id: hit?.getAttribute("href").match(/\/track\/([0-9A-Za-z]{22})/)?.[1] ?? null };
}

browser.runtime.onMessage.addListener((message) => {
  const [command, value, text] = message.split(" ");
  const run = {
    Open: () => open(text.replace("/track/", "")), Find: () => find(text),
    Play: () => play(true), Pause: () => play(false), PlayPause: () => press("control-button-playpause"),
    Next: () => press("control-button-skip-forward"), Previous: () => press("control-button-skip-back"),
    SetPosition: () => seek(value / 1e6),
  }[command];
  run?.();
});
