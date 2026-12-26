import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { androidVersion, newerVersion, apkUrl } from "../src/lib/domain/android.ts";
import { cleanProfile } from "../src/lib/domain/profile.ts";
import { beginSync, syncState } from "../src/lib/sync-status.ts";
import { resetHash, inviteHash } from "../src/lib/server/account-credentials.ts";
test("Android checks support the previous WebView, numeric comparison and pinned download paths", async () => {
  const release = JSON.parse(
    await readFile(new URL("../public/downloads/android.json", import.meta.url), "utf8"),
  );
  const gradle = await readFile(new URL("../android/app/build.gradle", import.meta.url), "utf8");
  assert(gradle.includes("versionName '" + release.version + "'"));
  assert(gradle.includes("versionCode " + release.versionCode));
  assert.equal(androidVersion("Android Chrome"), null);
  assert.equal(androidVersion("Android BangumiJournalAndroid/1.1"), "1.1");
  assert.equal(newerVersion("1.1", release.version), true);
  assert.equal(newerVersion("1.2", "1.2.0"), false);
  assert.equal(newerVersion("1.10.0", "1.3.1"), false);
  assert.equal(newerVersion("1.2.0", "2.0.0"), true);
  assert.equal(newerVersion("1.2.0", "2.0.0/path"), false);
  assert.match(apkUrl("1.1"), /^https:\/\/raw\.githubusercontent\.com\//);
  assert.equal(apkUrl("1.2.0"), "/downloads/bangumi-journal-android.apk");
});
test("profiles are bounded and avatar values cannot point to tracking hosts", () => {
  assert.deepEqual(cleanProfile({ nickname: "  夏天 ", avatar: "🌙" }), {
    nickname: "夏天",
    avatar: "🌙",
  });
  for (const avatar of ["https://example.org/image", "data:image/svg+xml,<svg/>", "a".repeat(70000)])
    assert.throws(() => cleanProfile({ nickname: "a", avatar }));
  assert.throws(() => cleanProfile({ nickname: "a".repeat(25), avatar: "🌙" }));
});
test("invites and password reset digests have separate purposes", () => {
  const key = "a".repeat(43);
  assert.notEqual(resetHash(key), inviteHash(key));
  assert.throws(() => resetHash(key.slice(1)));
});
test("overlapping cloud operations stay pending and account reads cannot clear library errors", () => {
  const a = beginSync("/api/library")!,
    b = beginSync("/api/account")!;
  a("failed");
  assert.equal(syncState(), "正在同步");
  b("success");
  assert.equal(syncState(), "网络异常");
  beginSync("/api/library")!("success");
  assert.equal(syncState(), "已同步");
  assert.equal(beginSync("/api/bangumi/search"), undefined);
});
