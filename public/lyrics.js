const STAMP = /^\s*\[(\d+):(\d+)(?:[.:](\d+))?\]/; // some files write [mm:ss:cc] instead of [mm:ss.cc]

const SUNG = /[\p{L}\p{N}]/u;    // blank lines and a lone "♪" mark where singing stops
const MIN_BREAK = 5;            // seconds; shorter pauses are not worth showing

// Parses LRC text into { synced, lines: [{ time, text }] }; time is null for untimed lyrics.
// Intros and marked interludes become lines with an `end` time and no text.
export function parseLrc(source) {
  const timed = [];
  const plain = [];
  for (const raw of source.split(/\r?\n/)) {
    let text = raw;
    const times = [];
    for (let m; (m = STAMP.exec(text)); text = text.slice(m[0].length)) {
      times.push(Number(m[1]) * 60 + Number(`${m[2]}.${m[3] ?? 0}`));
    }
    text = text.trim();
    if (times.length) {
      timed.push(...times.map((time) => ({ time, text })));
    } else if (!/^\[[a-z#]+:.*\]$/i.test(text)) { // skip tags such as [ti:...]
      plain.push({ time: null, text });
    }
  }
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
