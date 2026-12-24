// Reads the names, cover and lyrics stored inside MP3, M4A and FLAC files. Files without them give {}.
const latin = new TextDecoder("latin1");
const utf8 = new TextDecoder();

/** Old Japanese files hold Shift_JIS where the format says Latin-1. */
function oldText(bytes) {
  try { return new TextDecoder("shift_jis", { fatal: true }).decode(bytes); } catch { return latin.decode(bytes); }
}

const ENCODINGS = [oldText, (b) => new TextDecoder(b[0] === 0xfe ? "utf-16be" : "utf-16le").decode(b), (b) => new TextDecoder("utf-16be").decode(b), (b) => utf8.decode(b)];

/** Splits "text \0 rest" at the first terminator, which is two bytes wide in UTF-16. */
function cut(bytes, encoding) {
  const wide = encoding === 1 || encoding === 2 ? 2 : 1;
  let end = 0;
  while (end < bytes.length && (bytes[end] || (wide === 2 && bytes[end + 1]))) end += wide;
  return [bytes.subarray(0, end), bytes.subarray(end + wide)];
}

const picture = (bytes) => new Blob([bytes], { type: bytes[0] === 0x89 ? "image/png" : "image/jpeg" });
const synchsafe = (b, i) => (b[i] << 21) | (b[i + 1] << 14) | (b[i + 2] << 7) | b[i + 3];
const joined = (bytes) => bytes.filter((x, i) => x !== 0 || bytes[i - 1] !== 0xff); // undoes "unsynchronisation"

function id3(b) {
  const version = b[3];
  const out = {};
  if (version < 3) return out; // shortcut: ID3v2.2 is not read, add it if such old iTunes files turn up
  if (version === 3 && b[5] & 0x80) b = joined(b);
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let at = 10;
  if (b[5] & 0x40) at += version === 4 ? synchsafe(b, 10) : view.getUint32(10) + 4;
  while (at + 10 < b.length && b[at]) {
    const id = latin.decode(b.subarray(at, at + 4));
    const size = version === 4 ? synchsafe(b, at + 4) : view.getUint32(at + 4);
    let data = b.subarray(at + 10, at + 10 + size);
    if (version === 4 && b[at + 9] & 1) data = data.subarray(4); // starts with its own length
    if (version === 4 && b[at + 9] & 2) data = joined(data);
    at += 10 + size;
    const encoding = data[0];
    const read = ENCODINGS[encoding];
    if (!read) continue;
    const text = () => read(cut(data.subarray(1), encoding)[0]);
    if (id === "TIT2") out.title = text();
    else if (id === "TPE1") out.artist = text();
    else if (id === "TALB") out.album = text();
    else if (id === "TRCK") out.no = text();
    else if (id === "TYER" || id === "TDRC") out.year = text();
    else if (id === "USLT") out.lrc = read(cut(cut(data.subarray(4), encoding)[1], encoding)[0]);
    else if (id === "APIC") out.picture ??= picture(cut(cut(data.subarray(1), 0)[1].subarray(1), encoding)[1]);
  }
  return out;
}

function flac(b) {
  const out = {};
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let at = 4, last = false; !last && at + 4 < b.length;) {
    last = b[at] > 127;
    const type = b[at] & 127, size = view.getUint32(at) & 0xffffff, start = at + 4;
    at = start + size;
    if (at > b.length) break;
    if (type === 4) {
      let p = start + 4 + view.getUint32(start, true);
      for (let n = view.getUint32(p, true); n > 0; n--) {
        const length = view.getUint32(p += 4, true);
        const [name, ...value] = utf8.decode(b.subarray(p + 4, p + 4 + length)).split("=");
        const field = { title: "title", artist: "artist", album: "album", tracknumber: "no", date: "year", lyrics: "lrc" }[name.toLowerCase()];
        if (field) out[field] ??= value.join("=");
        p += length;
      }
    } else if (type === 6) {
      let p = start + 8 + view.getUint32(start + 4);
      p += 4 + view.getUint32(p) + 16;
      out.picture ??= picture(b.subarray(p + 4, p + 4 + view.getUint32(p)));
    }
  }
  return out;
}

function* atoms(b, at = 0) {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  while (at + 8 <= b.length) {
    const size = view.getUint32(at);
    if (size < 8) return;
    yield [latin.decode(b.subarray(at + 4, at + 8)), b.subarray(at + 8, at + size)];
    at += size;
  }
}
const inside = (b, name, skip) => [...atoms(b, skip)].find(([n]) => n === name)?.[1] ?? new Uint8Array();

function mp4(moov) {
  const out = {};
  for (const [name, box] of atoms(inside(inside(inside(moov, "udta"), "meta"), "ilst", 4))) {
    const data = inside(box, "data").subarray(8);
    const field = { "©nam": "title", "©ART": "artist", "©alb": "album", "©day": "year", "©lyr": "lrc" }[name];
    if (field) out[field] = utf8.decode(data);
    else if (name === "trkn") out.no = String(data[3]);
    else if (name === "covr") out.picture = picture(data);
  }
  return out;
}

const read = async (file, start, end) => new Uint8Array(await file.slice(start, end).arrayBuffer());

async function rawTags(file) {
  const head = await read(file, 0, 12);
  const magic = latin.decode(head);
  if (magic.startsWith("ID3")) return id3(await read(file, 0, 10 + synchsafe(head, 6)));
  if (magic.startsWith("fLaC")) return flac(await read(file, 0, 20e6)); // the tags come before the sound
  if (magic.slice(4, 8) !== "ftyp") return {};
  for (let at = 0; at < file.size;) {
    const box = await read(file, at, at + 16);
    const view = new DataView(box.buffer);
    if (box.length < 8) break;
    const size = view.getUint32(0) === 1 && box.length === 16 ? Number(view.getBigUint64(8)) : view.getUint32(0);
    if (latin.decode(box.subarray(4, 8)) === "moov") return mp4(await read(file, at + 8, at + size));
    if (size < 8) break;
    at += size;
  }
  return {};
}

/** { title, artist, album, no, year, lrc, picture }, each only when the file has it. */
export async function readTags(file) {
  const { picture: cover, no, year, ...texts } = await rawTags(file).catch(() => ({})); // damaged tags are no reason to refuse a song
  const out = {};
  for (const [k, v] of Object.entries(texts)) if (v.replaceAll("\0", "").trim()) out[k] = v.replaceAll("\0", "").trim();
  if (parseInt(no) > 0) out.no = Math.min(parseInt(no), 9999);
  if (/^[1-9]\d{3}/.test(year)) out.year = parseInt(year);
  if (cover?.size) out.picture = cover;
  return out;
}
