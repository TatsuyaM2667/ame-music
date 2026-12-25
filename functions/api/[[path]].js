// Pages Function: serves the library JSON and audio objects straight from R2.
// Bindings come from wrangler.toml: MUSIC (R2 bucket) and LIBRARY_KEY (object key of the JSON).

import { sendFile } from "../../server/lib.js";

export async function onRequestGet({ request, env }) {
  const { pathname } = new URL(request.url);

  if (pathname === "/api/library") {
    const obj = await env.MUSIC.get(env.LIBRARY_KEY ?? "library.json");
    if (!obj) return new Response("library not found", { status: 404 });
    return new Response(obj.body, {
      headers: { "content-type": "application/json", "cache-control": "private, max-age=300" },
    });
  }

  // Key goes in a query string: keys can start with "/", which path routing may collapse.
  if (pathname === "/api/audio") {
    const key = new URL(request.url).searchParams.get("key");
    if (!key) return new Response("bad key", { status: 400 });
    return sendFile(request, env, key);
  }

  return new Response("not found", { status: 404 });
}
