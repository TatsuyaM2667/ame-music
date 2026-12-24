// Carries messages between the AME Music app on this PC (native/web.zig) and the tab with Spotify's web player.
let socket = null;
let playerTab = null; // the tab the last report came from, or the one opened here
let last = {};

const tell = (report) => {
  last = report;
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(report));
};

async function spotifyTab() {
  if (playerTab !== null) {
    const tab = await browser.tabs.get(playerTab).catch(() => null);
    if (tab) return tab;
  }
  const tab = (await browser.tabs.query({ url: "https://open.spotify.com/*" }))[0]
    ?? await browser.tabs.create({ url: "https://open.spotify.com/", active: false });
  playerTab = tab.id;
  return tab;
}

let queue = Promise.resolve(); // one at a time, or two commands would open two tabs
async function pass(command) {
  const tab = await spotifyTab();
  // A tab that is loading does not listen yet; the app asks again until the song plays.
  await browser.tabs.sendMessage(tab.id, command).catch(() => tab.discarded && browser.tabs.reload(tab.id));
}

function connect() {
  socket = new WebSocket("ws://127.0.0.1:47655/spotify");
  socket.onopen = () => tell(last);
  socket.onmessage = ({ data }) => (queue = queue.then(() => pass(data)).catch(console.error));
  socket.onclose = () => setTimeout(connect, 5000); // the app is not running
}
connect();

browser.runtime.onMessage.addListener((report, { tab }) => {
  if (tab.id !== playerTab && playerTab !== null && !report.playing) return; // a second Spotify tab
  playerTab = tab.id;
  tell(report);
});
browser.tabs.onRemoved.addListener((id) => {
  if (id !== playerTab) return;
  playerTab = null;
  tell({});
});
