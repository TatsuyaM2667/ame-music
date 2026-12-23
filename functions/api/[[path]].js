// Pages Function: serves the library JSON and audio objects straight from R2.
// Bindings come from wrangler.toml: MUSIC (R2 bucket) and LIBRARY_KEY (object key of the JSON).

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

    // Passing the request headers lets R2 answer Range requests, which <audio> needs for seeking.
    const obj = await env.MUSIC.get(key, { range: request.headers });
    if (!obj) return new Response("not found", { status: 404 });

    const headers = new Headers();
    obj.writeHttpMetadata(headers);
    // Some videos were uploaded without a type, and Safari refuses to play those.
    if (!headers.has("content-type") && key.endsWith(".mp4")) headers.set("content-type", "video/mp4");
    headers.set("etag", obj.httpEtag);
    headers.set("accept-ranges", "bytes");
    headers.set("cache-control", "private, max-age=86400");

    // R2 may return range fields set to undefined, so check values rather than key presence.
    const r = obj.range ?? {};
    if (!request.headers.has("range") || (r.offset === undefined && r.length === undefined && r.suffix === undefined)) {
      headers.set("content-length", String(obj.size));
      return new Response(obj.body, { headers });
    }
    const length = r.suffix !== undefined ? Math.min(r.suffix, obj.size) : (r.length ?? obj.size - (r.offset ?? 0));
    const offset = r.suffix !== undefined ? obj.size - length : (r.offset ?? 0);
    headers.set("content-range", `bytes ${offset}-${offset + length - 1}/${obj.size}`);
    headers.set("content-length", String(length));
    return new Response(obj.body, { status: 206, headers });
  }

  return new Response("not found", { status: 404 });
}
