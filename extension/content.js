// Between apple.js, which runs in the page, and background.js. Pages cannot talk to add-ons themselves.
addEventListener("message", ({ source, data }) => {
  if (source === window && data?.ameReport) browser.runtime.sendMessage(data.ameReport);
});
browser.runtime.onMessage.addListener((command) => postMessage({ ameCommand: command }, location.origin));
