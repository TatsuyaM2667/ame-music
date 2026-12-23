// Artist profiles from Wikipedia (text, CC BY-SA) and Wikidata (facts, CC0). Neither needs a key.
// The browser asks them itself: both turn away servers after a few requests.

const MUSIC = /歌手|バンド|音楽|シンガー|ボカロ|VOCALOID|作曲|ユニット|ラッパー|ミュージシャン|アイドル|DJ|\b(singer|band|rapper|musician|songwriter|producer|duo|group|composer|orchestra|vocalist)\b/i;
const WIKIS = [
  ["ja", ["", " (歌手)", " (バンド)", " (音楽ユニット)", " (音楽グループ)", " (ミュージシャン)", " (音楽家)", " (ボカロP)", " (シンガーソングライター)", " (ラッパー)"]],
  ["en", ["", " (singer)", " (band)", " (musician)", " (rapper)", " (group)", " (duo)", " (DJ)", " (record producer)"]],
];

const bare = (s) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

async function get(host, params) {
  const url = `https://${host}/w/api.php?${new URLSearchParams({ format: "json", formatversion: 2, origin: "*", maxage: 604800, smaxage: 604800, ...params })}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new Error(`${host} ${res.status}`);
  return res.json();
}

const read = async (lang, titles) => (await get(`${lang}.wikipedia.org`, {
  action: "query", titles: titles.join("|"), redirects: 1, prop: "extracts|pageprops|info|langlinks",
  exintro: 1, explaintext: 1, exlimit: 20, inprop: "url", lllang: "ja", lllimit: 50,
})).query?.pages ?? [];

/** The article about a musician of exactly this name. Many names are also words or people, so the text must be about music. */
async function article(name) {
  const names = [...new Set([name, name.replace(/\s/g, "")])];
  for (const [lang, endings] of WIKIS) {
    const pages = await read(lang, names.flatMap((n) => endings.map((e) => n + e)));
    const page = pages.find((p) => p.extract && !("disambiguation" in (p.pageprops ?? {}))
      && bare(p.title.replace(/ \([^)]*\)$/, "")) === bare(name) && MUSIC.test(p.extract.slice(0, 300)));
    const japanese = page?.langlinks?.[0]?.title; // "Avicii" is only found in English, but has a Japanese article
    if (japanese) return (await read("ja", [japanese])).find((p) => p.extract) ?? page;
    if (page) return page;
  }
  return null;
}

const best = (claims, id) => {
  const list = (claims[id] ?? []).filter((c) => c.rank !== "deprecated" && c.mainsnak.datavalue);
  const preferred = list.filter((c) => c.rank === "preferred");
  return (preferred.length ? preferred : list).map((c) => c.mainsnak.datavalue.value);
};

async function facts(item) {
  const { entities } = await get("www.wikidata.org", { action: "wbgetentities", ids: item, props: "claims" });
  const claims = entities[item].claims ?? {};
  const [place] = [...best(claims, "P740"), ...best(claims, "P19"), ...best(claims, "P495")];
  const genres = best(claims, "P136").slice(0, 3);
  const ids = [place, ...genres].filter(Boolean).map((v) => v.id);
  const names = ids.length
    ? (await get("www.wikidata.org", { action: "wbgetentities", ids: [...new Set(ids)].join("|"), props: "labels", languages: "ja|en" })).entities
    : {};
  const label = (v) => names[v?.id]?.labels?.ja?.value ?? names[v?.id]?.labels?.en?.value ?? "";
  const [began] = [...best(claims, "P2031"), ...best(claims, "P571")];
  const [site] = best(claims, "P856");
  return {
    since: began ? `${Number(began.time.slice(1, 5))}年` : "",
    origin: label(place),
    genres: genres.map(label).filter(Boolean).join("、"),
    site: /^https?:\/\//.test(site ?? "") ? site : "",
  };
}

/** { bio, source, since, origin, genres, site } or null when there is no article. Throws when the service fails. */
export async function lookUp(name) {
  if (!bare(name) || /[|#<>[\]{}]/.test(name)) return null; // not allowed in article titles
  const page = await article(name);
  if (!page) return null;
  const item = page.pageprops?.wikibase_item;
  const known = item ? await facts(item).catch(() => ({})) : {}; // the text is worth showing without the facts
  return { bio: page.extract.trim().slice(0, 1500), source: page.fullurl, ...known };
}
