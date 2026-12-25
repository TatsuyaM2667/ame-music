// Firefox refuses protected songs once anything has routed the player's sound through Web Audio, as equalizers and volume
// boosters do, even switched off. So here that is refused instead. Apple's page does it itself for its unprotected previews.
// Not for Spotify: its player goes through Web Audio on its own and may not start without it.
{
  const allow = (media) => {
    if (media?.dataset?.testid !== "preview-player") throw new DOMException("Protected music cannot be captured", "NotSupportedError");
  };
  const capture = AudioContext.prototype.createMediaElementSource;
  AudioContext.prototype.createMediaElementSource = function (media) {
    allow(media);
    return capture.call(this, media);
  };
  globalThis.MediaElementAudioSourceNode = new Proxy(MediaElementAudioSourceNode, {
    construct(Node, args) {
      allow(args[1]?.mediaElement);
      return new Node(...args);
    },
  });
}
