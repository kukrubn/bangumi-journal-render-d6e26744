// Run privately on the operator's computer with the restricted site runtime configuration.
import { randomBytes, createHash } from "node:crypto";
import pg from "pg";
const database = process.env.JOURNAL_DATABASE_URL;
const uid = process.env.JOURNAL_DEV_OWNER;
if (!database || !uid) throw Error("Load the site runtime environment first");
const url = new URL(process.argv[2] ?? "");
if (url.protocol !== "https:" || url.username || url.password || url.origin !== process.argv[2])
  throw Error("Specify the exact HTTPS site origin, without a trailing slash");
if (!process.stdout.isTTY) throw Error("Use a private interactive terminal, never application logs");
const token = randomBytes(32).toString("base64url");
const digest = createHash("sha256")
  .update("journal-reset-v1:" + token)
  .digest("hex");
const client = new pg.Client({ connectionString: database });
try {
  await client.connect();
  await client.query("select app_private.issue_reset($1,$1,$2)", [uid, digest]);
  console.log("管理员一次性重置链接（30 分钟内有效，请勿分享）\n" + url.origin + "/reset#" + token);
} catch {
  process.exitCode = 1;
  console.error("无法签发，请检查数据库连接、站点管理员和迁移版本。");
} finally {
  await client.end();
}
