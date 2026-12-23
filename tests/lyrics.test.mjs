import assert from "node:assert/strict";
import test from "node:test";
import { activeTime, parseLrc } from "../public/lyrics.js";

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
