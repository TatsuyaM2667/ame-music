import assert from "node:assert/strict";
import test from "node:test";
import { readTags } from "../public/tags.js";

const bytes = (...parts) => parts.flatMap((p) => (typeof p === "string" ? [...Buffer.from(p, "latin1")] : p instanceof Uint8Array ? [...p] : p));
const size = (n) => [0, 0, n >> 8, n & 255];
const frame = (id, data) => bytes(id, size(data.length), 0, 0, data);
const id3 = (...frames) => { const all = frames.flat(); return new Blob([new Uint8Array(bytes("ID3", 3, 0, 0, 0, 0, all.length >> 7, all.length & 127, all))]); };
const utf16 = (text) => bytes(0xff, 0xfe, Buffer.from(text, "utf16le"));

test("ID3: UTF-16, Shift_JIS, a cover after a UTF-16 description, lyrics, number and year", async () => {
  const jpeg = [0xff, 0xd8, 0, 0, 1];
  const { picture, ...tags } = await readTags(id3(
    frame("TIT2", bytes(1, utf16("夜に駆ける"))), frame("TPE1", bytes(0, 0x83, 0x88, 0x83, 0x8b)), frame("TALB", bytes(0, "Beyonc", 0xe9)),
    frame("TRCK", bytes(0, "3/12")), frame("TYER", bytes(0, "2019")), frame("USLT", bytes(1, "jpn", utf16(""), 0, 0, utf16("[00:01.00]沈む"))),
    frame("APIC", bytes(1, "image/jpeg", 0, 3, utf16("表紙"), 0, 0, jpeg)),
  ));
  assert.deepEqual(tags, { title: "夜に駆ける", artist: "ヨル", album: "Beyoncé", no: 3, year: 2019, lrc: "[00:01.00]沈む" });
  assert.deepEqual([...new Uint8Array(await picture.arrayBuffer())], jpeg);
});

test("files without tags, or with damaged ones, give nothing", async () => {
  for (const data of ["", "hello", "ID3", "fLaC\x04\0\xff\xff", "\0\0\0\x08ftypM4A ", "ID3\x03\0\0\0\0\x01\x01TIT2\xff\xff\xff\xff\0\0\x07"]) {
    assert.deepEqual(await readTags(new Blob([new Uint8Array(bytes(data))])), {}, JSON.stringify(data));
  }
});
