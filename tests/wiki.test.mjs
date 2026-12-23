import assert from "node:assert/strict";
import { test } from "node:test";
import { lookUp } from "../public/wiki.js";

const reply = (t, pages, status = 200) => t.mock.method(globalThis, "fetch", async () => Response.json({ query: { pages } }, { status }));
const page = (title, extract, pageprops = {}) => ({ title, extract, pageprops, fullurl: "https://ja.wikipedia.org/wiki/x" });

test("lookUp: takes the musician, not a namesake, a list of meanings or a similar name", async (t) => {
  reply(t, [
    page("Eve", "Eveは音楽など。", { disambiguation: "" }), page("Eve (映画)", "Eveは、日本の映画。"),
    page("Evelyn (歌手)", "Evelynは、日本の歌手。"), page("Eve (歌手)", "Eveは、日本の歌手。"),
  ]);
  assert.deepEqual(await lookUp("Eve"), { bio: "Eveは、日本の歌手。", source: "https://ja.wikipedia.org/wiki/x" });
});

test("lookUp: null when there is no article, an error when the service fails", async (t) => {
  reply(t, [{ title: "Eve", missing: true }]);
  assert.equal(await lookUp("Eve"), null);
  reply(t, [], 429);
  await assert.rejects(lookUp("Eve"));
});

test("lookUp: an artist found in English is shown in Japanese when that article exists", async (t) => {
  t.mock.method(globalThis, "fetch", async (url) => {
    const titles = new URL(url).searchParams.get("titles").split("|");
    const en = url.includes("//en.");
    const pages = en ? [{ ...page("Avicii", "Avicii was a Swedish DJ."), langlinks: [{ title: "アヴィーチー" }] }]
      : titles.includes("アヴィーチー") ? [page("アヴィーチー", "アヴィーチーは、DJ。")] : [];
    return Response.json({ query: { pages } });
  });
  assert.equal((await lookUp("Avicii")).bio, "アヴィーチーは、DJ。");
});
