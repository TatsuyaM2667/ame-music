// Search, shuffle and colour picking run in Zig; queue stepping and time formatting run in Odin.
const enc = new TextEncoder();
const dec = new TextDecoder();

const [zig, odin] = await Promise.all(
  ["search", "player"].map(async (name) => {
    const { instance } = await WebAssembly.instantiateStreaming(fetch(`/wasm/${name}.wasm`), {});
    return instance.exports;
  }),
);

const BUF = 1 << 16;
const HAY = 4096; // shortcut: the query is capped at 4 KiB and each searched text at 60 KiB
const buffer = () => new Uint8Array(zig.memory.buffer, zig.buffer(), BUF);

/** Returns the items whose text contains the query, ignoring ASCII case. */
export function search(items, textOf, query) {
  const needle = enc.encode(query.trim()).subarray(0, HAY);
  buffer().set(needle, 0);
  return items.filter((item) => {
    const hay = enc.encode(textOf(item)).subarray(0, BUF - HAY);
    buffer().set(hay, HAY);
    return zig.matches(HAY, hay.length, 0, needle.length);
  });
}

/** Shuffled copy; keeps the original order if Zig refuses because the list is too long. */
export function shuffled(list) {
  const n = zig.shuffle(list.length, (Math.random() * 2 ** 32) >>> 0);
  if (n === 0) return [...list];
  return Array.from(new Uint32Array(zig.memory.buffer, zig.order_ptr(), n), (i) => list[i]);
}

/** Main hue of an image in degrees, or -1 when it is grey. */
export function dominantHue(img) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 32;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(img, 0, 0, 32, 32);
  const { data } = ctx.getImageData(0, 0, 32, 32);
  buffer().set(data);
  return zig.dominant_hue(data.length);
}

/** Loudness (0-255) of n bands from an AnalyserNode's frequency data. */
export function bandLevels(spectrum, rate, n) {
  buffer().set(spectrum);
  zig.bands(spectrum.length, rate, n, HAY);
  return buffer().slice(HAY, HAY + n);
}

export const REPEAT = { off: 0, all: 1, one: 2 };
export const nextIndex = (pos, count, mode) => odin.next_index(pos, count, mode);
export const prevIndex = (pos, count) => odin.prev_index(pos, count);

export function fmtTime(sec) {
  if (!Number.isFinite(sec)) return "0:00";
  const n = odin.format_time(Math.max(0, Math.floor(sec)));
  return dec.decode(new Uint8Array(odin.memory.buffer, odin.time_ptr(), n));
}
