// Sets a new password for an account that already exists: node scripts/reset_password.mjs <name>
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { stretch } from "../public/store.js";
import { hashOf, keyOf, randomHex } from "../server/lib.js";

/** Only a checked name and hex reach the SQL, because wrangler takes no bound values. */
export async function resetSql(name, password) {
  if (!/^[\p{L}\p{N}_-]{2,20}$/u.test(name)) throw new Error("名前は2〜20文字で、文字・数字・_・- が使えます");
  if (password.length < 8) throw new Error("パスワードは8文字以上にしてください");
  const salt = randomHex(16);
  const hash = await hashOf(salt, await stretch(name, password));
  return `UPDATE users SET salt = '${salt}', hash = '${hash}' WHERE name_key = '${keyOf(name)}' RETURNING name`;
}

async function askHidden(question) {
  process.stdout.write(question);
  const output = new Writable({ write: (chunk, encoding, done) => done() });
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  rl.on("SIGINT", () => {
    console.log("\n中止しました。パスワードは変わっていません");
    process.exit(130);
  });
  const answer = await rl.question("");
  rl.close();
  console.log();
  return answer;
}

async function main(name) {
  if (!name) throw new Error("使い方: node scripts/reset_password.mjs <名前>");
  if (!process.stdin.isTTY) throw new Error("ターミナルで直接実行してください");
  const password = await askHidden("新しいパスワード（8文字以上、画面には出ません）: ");
  const sql = await resetSql(name, password);
  if ((await askHidden("もう一度: ")) !== password) throw new Error("2つのパスワードが違います。変更していません");

  const { status, stdout, stderr } = spawnSync("npx", ["wrangler", "d1", "execute", "ame-music", "--remote", "--json", "--command", sql], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (status !== 0) throw new Error(`データベースを更新できませんでした\n${stderr ?? ""}${stdout ?? ""}`);
  const user = JSON.parse(stdout)[0].results[0];
  if (!user) throw new Error(`「${name}」というアカウントはありません`);
  console.log(`「${user.name}」のパスワードを変えました`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main(process.argv[2]).catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}
