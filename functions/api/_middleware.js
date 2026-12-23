import { fail, sessionUser } from "../../server/lib.js";

// Everything under /api needs a session, except signing in and up.
export async function onRequest({ request, env, data, next }) {
  const url = new URL(request.url);
  if (!["GET", "HEAD"].includes(request.method) && request.headers.get("origin") !== url.origin) {
    return fail(403, "別のサイトからの操作はできません");
  }
  data.user = await sessionUser(request, env);
  if (!data.user && !url.pathname.startsWith("/api/auth/")) return fail(401, "ログインしてください");
  return next();
}
