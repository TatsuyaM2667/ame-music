import { json, randomHex } from "../../server/lib.js";

// The member's key for other music apps, see functions/rest/.
const save = (env, user, key) => env.DB.prepare("UPDATE users SET api_key = ? WHERE id = ?").bind(key, user.id).run();

export const onRequestGet = async ({ env, data: { user } }) =>
  json({ key: (await env.DB.prepare("SELECT api_key FROM users WHERE id = ?").bind(user.id).first()).api_key });

/** Makes a new key; the old one stops working. */
export async function onRequestPost({ env, data: { user } }) {
  const key = randomHex(16);
  await save(env, user, key);
  return json({ key });
}

export async function onRequestDelete({ env, data: { user } }) {
  await save(env, user, null);
  return json({ key: null });
}
