// Pictures added on the admin page. The other covers are static files in public/art.
export async function onRequestGet({ env, params }) {
  const obj = /^[0-9a-f]{16}-(112|400|512)\.jpg$/.test(params.file) && await env.MUSIC.get(`ame-music/art/${params.file}`);
  if (!obj) return new Response("not found", { status: 404 });
  return new Response(obj.body, { headers: { "content-type": "image/jpeg", "cache-control": "public, max-age=31536000, immutable" } });
}
