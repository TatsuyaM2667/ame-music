import assert from "node:assert/strict";
import test from "node:test";
import { activeTime, align, parseLrc, toLines, toLrc } from "../public/lyrics.js";

test("timed lyrics: tags dropped, sorted, repeats expanded, [mm:ss:cc] accepted", () => {
  const { synced, lines } = parseLrc("[ti:x]\r\n[00:05.50]b\r\n[00:01.05][01:00:25]a\r\n[00:03.00]\r\n");
  assert.equal(synced, true);
  assert.deepEqual(lines, [{ time: 1.05, text: "a" }, { time: 5.5, text: "b" }, { time: 60.25, text: "a" }]);
});

test("untimed lyrics keep blank lines; empty files give no lines", () => {
  assert.deepEqual(parseLrc("a\n\n[サビ]").lines.map((l) => l.text), ["a", "", "[サビ]"]);
  assert.deepEqual(parseLrc("[ti:x]\n\n").lines, []);
});

test("breaks: intro and marked pauses of 5 s or more, merged, never over a sung line", () => {
  const shape = (s) => parseLrc(s).lines.map((l) => l.text || [l.time, l.end]);
  assert.deepEqual(shape("[00:06.00]a\n[00:08.00]\n[00:09.00]♪\n[00:20.00]b\n[00:22.00]\n[00:24.00]c\n[00:30.00]"),
    [[0, 6], "a", [8, 20], "b", "c"]);
  assert.deepEqual(shape("[00:01.00]a\n[00:01.00]\n[00:10.00]b"), ["a", "b"]); // blank translation of "a"
  assert.deepEqual(parseLrc("[00:01.00]♪").lines, []);
});

test("activeTime", () => {
  const { lines } = parseLrc("[00:01.00]a\n[00:02.00]b\n[00:02.00]訳");
  assert.equal(activeTime(lines, 0.5), null);
  assert.equal(activeTime(lines, 1.9), 1);
  assert.equal(activeTime(lines, 99), 2);
});

test("editing: lines keep their order until all have a time, and survive being written and read", () => {
  assert.deepEqual(toLines("[ti:x]\n[00:05.50]b\n\nc\n[00:09.00]♪"), [{ time: 5.5, text: "b" }, { time: null, text: "c" }, { time: 9, text: "♪" }]);
  assert.deepEqual(toLines("[00:05.00][00:01.00]a\n[00:03.00]b").map((l) => l.time), [1, 3, 5]);
  const lines = [{ time: 59.996, text: "a" }, { time: 61.25, text: "b" }, { time: null, text: "c" }];
  assert.equal(toLrc(lines), "[01:00.00]a\n[01:01.25]b\nc");
  assert.deepEqual(toLines(toLrc(lines)).map((l) => l.time), [60, 61.25, null]);
});

test("align: heard lines get their times, misheard ones land between them", () => {
  const say = (start, text) => [...text].map((c, i) => [start + i * 0.2, c]);
  const got = align(["夜に駆ける", "Hello, World!", "聞き取れない行", "君だけが"], [...say(1, "ご視聴"), ...say(10, "夜に書ける"), [20, " hello"], [20.5, " world"], ...say(40, "君だけが")]);
  assert.deepEqual(got.map((l) => l.time), [10, 20, 30, 40]);
  assert.deepEqual(align(["a", "b"], []).map((l) => l.time), [null, null]);
});
