import { json, listFiles } from "../../../server/lib.js";

/** How much the bucket holds right now. Counted from the files: Cloudflare's own figures lag behind. */
export async function onRequestGet({ env }) {
  return json({ bytes: (await listFiles(env)).reduce((sum, f) => sum + f.size, 0) });
}
