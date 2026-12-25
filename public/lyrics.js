const STAMP = /^\s*\[(\d+):(\d+)(?:[.:](\d+))?\]/; // some files write [mm:ss:cc] instead of [mm:ss.cc]

const SUNG = /[\p{L}\p{N}]/u;    // blank lines and a lone "♪" mark where singing stops
const MIN_BREAK = 5;            // seconds; shorter pauses are not worth showing

// Reads LRC text line by line: { timed, plain }, each { time, text, at } with `at` the number of the line in the file.
function split(source) {
  const timed = [];
  const plain = [];
  for (const [at, raw] of source.split(/\r?\n/).entries()) {
    let text = raw;
    const times = [];
    for (let m; (m = STAMP.exec(text)); text = text.slice(m[0].length)) {
      times.push(Number(m[1]) * 60 + Number(`${m[2]}.${m[3] ?? 0}`));
    }
    text = text.trim();
    if (times.length) {
      timed.push(...times.map((time) => ({ time, text, at })));
    } else if (!/^\[[a-z#]+:.*\]$/i.test(text)) { // skip tags such as [ti:...]
      plain.push({ time: null, text, at });
    }
  }
  return { timed, plain };
}

// Parses LRC text into { synced, lines: [{ time, text }] }; time is null for untimed lyrics.
// Intros and marked interludes become lines with an `end` time and no text.
export function parseLrc(source) {
  const [timed, plain] = Object.values(split(source)).map((list) => list.map(({ time, text }) => ({ time, text })));
  if (timed.some((l) => SUNG.test(l.text))) return { synced: true, lines: withBreaks(timed) };
  return { synced: false, lines: plain.some((l) => l.text) ? plain : [] };
}

function withBreaks(timed) {
  const sung = timed.filter((l) => SUNG.test(l.text)).sort((a, b) => a.time - b.time);
  const pauses = new Set([0, ...timed.filter((l) => !SUNG.test(l.text)).map((l) => l.time)]);
  const breaks = new Map(); // keyed by end, so several marks in one pause give one break
  for (const time of [...pauses].sort((a, b) => b - a)) {
    const end = sung.find((l) => l.time >= time)?.time;
    if (end - time >= MIN_BREAK) breaks.set(end, { time, end, text: "" });
  }
  return [...sung, ...breaks.values()].sort((a, b) => a.time - b.time);
}

// Time stamp of the line being sung at `now`, or null before the first line.
export function activeTime(lines, now) {
  return lines.findLast((l) => l.time <= now)?.time ?? null;
}

// ---- Making LRC files, see timing.js -----------------------------------

const round = (time) => Math.round(Math.max(0, time) * 100) / 100;
export const stamp = (time) => `${String(Math.floor(round(time) / 60)).padStart(2, "0")}:${(round(time) % 60).toFixed(2).padStart(5, "0")}`;

/** Every line of an LRC file or of plain lyrics as { time, text }, time null while unknown. Tags and blank lines go, "♪" stays. */
export function toLines(source) {
  const { timed, plain } = split(source);
  const kept = [...timed.filter((l) => l.text), ...plain.filter((l) => l.text)];
  return (kept.every((l) => l.time !== null) ? kept.sort((a, b) => a.time - b.time) : kept.sort((a, b) => a.at - b.at)).map(({ time, text }) => ({ time, text }));
}

export const toLrc = (lines) => lines.map((l) => (l.time === null ? l.text : `[${stamp(l.time)}]${l.text}`)).join("\n");

const letters = (text) => [...text.normalize("NFKC").toLowerCase()].filter((c) => SUNG.test(c));

/**
 * Gives plain lyrics the times at which speech recognition heard them. `heard`: [[seconds, word]]. What it misheard, or
 * wrote in other characters, is skipped: a line counts as found from a third of its letters, the rest is spread between those.
 */
export function align(texts, heard) {
  const own = texts.flatMap((text, line) => letters(text).map((c) => ({ c, line })));
  const said = heard.flatMap(([time, word]) => letters(word).map((c) => ({ c, time })));
  // The longest common subsequence of both. shortcut: a table of all pairs, a few MB for a song; enough up to an hour of speech.
  const width = said.length + 1, best = new Uint16Array((own.length + 1) * width);
  for (let i = own.length - 1; i >= 0; i--) for (let j = said.length - 1; j >= 0; j--) {
    best[i * width + j] = own[i].c === said[j].c ? best[(i + 1) * width + j + 1] + 1 : Math.max(best[(i + 1) * width + j], best[i * width + j + 1]);
  }
  const lines = texts.map((text) => ({ time: null, text, size: letters(text).length, hits: [] }));
  for (let i = 0, j = 0, at = 0; i < own.length && j < said.length;) {
    if (i === 0 || own[i].line !== own[i - 1].line) at = i; // where this line starts
    if (own[i].c === said[j].c) lines[own[i].line].hits.push({ place: i++ - at, time: said[j++].time });
    else if (best[(i + 1) * width + j] >= best[i * width + j + 1]) i++;
    else j++;
  }
  let last = -1;
  for (const l of lines) {
    if (l.hits.length < Math.max(2, l.size / 3)) continue;
    // The first letter with a neighbour right after it: a single one may belong to another line.
    const first = l.hits.find((h, k) => l.hits[k + 1]?.place === h.place + 1 && l.hits[k + 1].time - h.time < 2) ?? l.hits[0];
    l.time = Math.max(last + 0.1, first.time - first.place * 0.15);
    last = l.time;
  }
  const known = lines.flatMap((l, i) => (l.time === null ? [] : [i]));
  if (!known.length) return texts.map((text) => ({ time: null, text }));
  return lines.map(({ time, text }, i) => {
    if (time !== null) return { time: round(time), text };
    const a = known.findLast((k) => k < i), b = known.find((k) => k > i);
    const guess = a === undefined ? lines[b].time - (b - i) * 4 : b === undefined ? lines[a].time + (i - a) * 4
      : lines[a].time + (lines[b].time - lines[a].time) * (i - a) / (b - a);
    return { time: round(guess), text };
  });
}
