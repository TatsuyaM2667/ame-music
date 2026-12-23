import { fail, json, sha256 } from "../../../server/lib.js";

const PREFIX = "ame-music/art/";

/** Every picture already in the bucket, to choose from. */
export async function onRequestGet({ env }) {
  const keys = [];
  let cursor;
  do {
    const page = await env.MUSIC.list({ cursor });
    keys.push(...page.objects.map((o) => o.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return json(keys.filter((k) => /\.(jpe?g|png|webp|avif|gif)$/i.test(k) && !k.startsWith(PREFIX)));
}

/** Stores the JPEGs the browser made, one form field per size, and returns the id to use as cover or photo. */
export async function onRequestPost({ request, env }) {
  const form = await request.formData().catch(() => null);
  const files = [];
  for (const size of ["112", "400", "512"]) {
    const file = form?.get(size);
    if (!file) continue;
    const bytes = typeof file === "string" ? new Uint8Array() : new Uint8Array(await file.arrayBuffer());
    if (bytes.length > 1e6 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return fail(400, "この画像は使えません");
    files.push([size, bytes]);
  }
  if (!files.length) return fail(400, "画像がありません");
  const id = (await sha256(files.map(([size, bytes]) => size + bytes.join()).join())).slice(0, 16);
  await Promise.all(files.map(([size, bytes]) => env.MUSIC.put(`${PREFIX}${id}-${size}.jpg`, bytes)));
  return json({ id: `u/${id}` });
}
