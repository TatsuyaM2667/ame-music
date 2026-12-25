// Runs before the pages' own scripts, see page() in Ame.kt.
if (location.host === "music.apple.com") {
  addEventListener("message", ({ source, data }) => {
    if (source !== window || !data?.ameReport) return;
    MusicKit.getInstance().volume = 1; // phones have their own volume keys
    ameNative.postMessage(JSON.stringify(data.ameReport));
  });
} else {
  window.amePhone = true;
  window.webkit = { messageHandlers: { ame: { postMessage: (message) => ameNative.postMessage(message) } } };
}
