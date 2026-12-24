import { json } from "../../server/lib.js";

/** The member's 50 most played songs of every month, newest month first. Months change at midnight in Japan. */
export async function onRequestGet({ env, data: { user } }) {
  const { results } = await env.DB.prepare(
    `SELECT month, key, n FROM (
       SELECT month, key, n, ROW_NUMBER() OVER (PARTITION BY month ORDER BY n DESC, last DESC) AS place FROM (
         SELECT strftime('%Y-%m', at / 1000, 'unixepoch', '+9 hours') AS month, key, COUNT(*) AS n, MAX(at) AS last
         FROM plays WHERE user_id = ? GROUP BY month, key))
     WHERE place <= 50 ORDER BY month DESC, place`,
  ).bind(user.id).all();
  return json(results);
}
