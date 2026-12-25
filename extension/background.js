// Carries messages between the AME Music app on this PC (native/web.zig) and the tabs with the web players.
const SITES = { apple: "https://music.apple.com/", spotify: "https://open.spotify.com/" };
let socket = null;
const tabs = {}; // service -> the tab its last report came from, or the one opened here
const last = {}; // service -> its last report

const tell = (service, report) => {
  last[service] = { ...report, service };
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(last[service]));
};

async function tabOf(service) {
  const known = tabs[service] !== undefined && await browser.tabs.get(tabs[service]).catch(() => null);
  if (known) return known;
  const tab = (await browser.tabs.query({ url: `${SITES[service]}*` }))[0]
    ?? await browser.tabs.create({ url: SITES[service], active: false });
  tabs[service] = tab.id;
  return tab;
}

let queue = Promise.resolve(); // one at a time, or two commands would open two tabs
async function pass(command) {
  // "<method> <number> <text>": what Spotify is to do carries a text that starts with "/", see public/remote.js
  const tab = await tabOf(command.split(" ")[2]?.startsWith("/") ? "spotify" : "apple");
  // A tab that is loading does not listen yet; the app asks again until the song plays.
  await browser.tabs.sendMessage(tab.id, command).catch(() => tab.discarded && browser.tabs.reload(tab.id));
}

function connect() {
  socket = new WebSocket("ws://127.0.0.1:47655/web");
  socket.onopen = () => Object.entries(last).forEach(([service, report]) => tell(service, report));
  socket.onmessage = ({ data }) => (queue = queue.then(() => pass(data)).catch(console.error));
  socket.onclose = () => setTimeout(connect, 5000); // the app is not running
}
connect();

browser.runtime.onMessage.addListener(({ service = "apple", ...report }, { tab }) => {
  if (report.answer) { // to a question, so not the state of the player; that one goes last, because the app repeats the last message
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ service, answer: report.answer }));
    return last[service] && tell(service, last[service]);
  }
  if (tab.id !== tabs[service] && tabs[service] !== undefined && !report.playing) return; // a second tab of the same service
  tabs[service] = tab.id;
  tell(service, report);
});
browser.tabs.onRemoved.addListener((id) => {
  const service = Object.keys(tabs).find((s) => tabs[s] === id);
  if (!service) return;
  delete tabs[service];
  tell(service, {});
});
