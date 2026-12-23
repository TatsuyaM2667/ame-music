import { body, fail, isArt, isKey, json } from "../../../server/lib.js";

const text = (max) => (v) => typeof v === "string" && v.length <= max;
const FIELDS = {
  bio: text(5000), since: text(100), origin: text(100), genres: text(200), photo: isArt,
  site: (v) => v === "" || (text(500)(v) && /^https?:\/\//.test(v)), // it becomes a link
};

// null goes back to the automatic value; "" shows nothing.
export async function onRequestPatch({ request, env }) {
  const { name, edit } = await body(request);
  if (!isKey(name) || name.length > 200 || !edit || typeof edit !== "object") return fail(400, "アーティスト名が正しくありません");
  for (const [k, v] of Object.entries(edit)) {
    if (!Object.hasOwn(FIELDS, k) || (v !== null && !FIELDS[k](v))) {
      return fail(400, k === "site" ? "公式サイトは https:// から始まるURLにしてください" : "入力が長すぎるか、正しくありません");
    }
  }
  await env.DB.prepare(
    "INSERT INTO artists (name, edit) VALUES (?1, json_patch('{}', ?2)) ON CONFLICT (name) DO UPDATE SET edit = json_patch(edit, ?2)",
  ).bind(name, JSON.stringify(edit)).run();
  return json({});
}
