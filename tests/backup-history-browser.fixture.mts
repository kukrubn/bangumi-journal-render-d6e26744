import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { ownerHeader } from "../src/lib/domain/shelf-sync.ts";

const panel = (page: Page) => page.locator(".snapshot-panel");
const versions = (page: Page) => panel(page).getByRole("listitem");
const interval = (page: Page) => panel(page).getByRole("combobox", { name: "定期备份" });
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).filter({ visible: true }).first();

// Isolated guest on a loopback server, no real files and no external services.
export async function checkBackupHistory(page: Page, url: string) {
  assert.equal(new URL(url).hostname, "127.0.0.1");
  const browserUploads: string[] = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname === "/api/backup") browserUploads.push(r.method());
  });
  const now = Date.now();
  await page.clock.setFixedTime(new Date(now));
  await page.goto(url + "/guest#anime");
  await button(page, "手动添加").click();
  const dialog = page.getByRole("dialog");
  await dialog.locator('[name="title_cn"]').fill("旧月");
  await dialog.locator('[name="total_episodes"]').fill("12");
  await button(page, "保存番剧").click();
  await button(page, "进度加一 旧月").waitFor();
  await page.goto(url + "/guest/settings");
  assert.equal(await interval(page).inputValue(), "off");
  assert.equal(await versions(page).count(), 0);
  await interval(page).selectOption("daily");
  await versions(page)
    .first()
    .getByText(/定期 · 1 部番剧/)
    .waitFor();
  const downloaded = page.waitForEvent("download");
  await versions(page).first().getByRole("button", { name: "下载" }).click();
  const file = await downloaded;
  assert.match(file.suggestedFilename(), /snapshot-.*\.json$/);
  const chunks: Buffer[] = [];
  for await (const chunk of await file.createReadStream()) chunks.push(Buffer.from(chunk));
  const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  assert.equal(data.schemaVersion, 2);
  assert.equal(data.tables.library_entries[0].title_cn, "旧月");
  assert.equal(data.tables.library_entries[0].watched_episodes, 0);
  await page.goto(url + "/guest#anime");
  await button(page, "进度加一 旧月").click();
  await page.locator('.entry-card progress[value="1"]:visible').waitFor();

  // Simulate the next foreground activation without opening settings.
  await page.clock.setFixedTime(new Date(now + 86_401_000));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForFunction(async () => {
    const request = indexedDB.open("bangumi-journal-backups");
    return new Promise<boolean>((resolve, reject) => {
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const history = db.transaction("history").objectStore("history").get("guest");
        history.onsuccess = () => {
          db.close();
          resolve(history.result?.versions.length === 2);
        };
      };
    });
  });
  await page.goto(url + "/guest/settings");
  await versions(page).nth(1).waitFor();
  assert.equal(await versions(page).count(), 2);
  await versions(page).nth(1).getByRole("button", { name: "预览恢复" }).click();
  await page
    .locator(".restore-preview")
    .getByText(/冲突 1 条/)
    .waitFor();
  const overwrite = page.getByRole("checkbox", { name: "全部采用备份" });
  assert.equal(await overwrite.isChecked(), false);
  await overwrite.check();
  await page.getByRole("button", { name: /确认恢复 1 条/ }).click();
  await page.getByText(/恢复完成，写入 1 条/).waitFor();
  await interval(page).selectOption("off");
  await button(page, "立即备份").click();
  await versions(page).first().getByText(/手动/).waitFor();
  assert.equal(await versions(page).count(), 3);
  await versions(page).first().getByRole("button", { name: "删除" }).click();
  await button(page, "确认删除快照").click();
  await versions(page).nth(2).waitFor({ state: "hidden" });
  await page.clock.setFixedTime(new Date(now + 15 * 86_400_000));
  await page.reload();
  assert.equal(await interval(page).inputValue(), "off");
  assert.equal(await versions(page).count(), 2);
  assert(await panel(page).evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await page.goto(url + "/guest#anime");
  await page.locator('.entry-card progress[value="0"]:visible').waitFor();
  assert.deepEqual(browserUploads, []);
}

// Called on the signed-in test account's settings screen immediately before logout.
export async function checkCloudBackup(page: Page) {
  assert.equal(new URL(page.url()).hostname, "127.0.0.1");
  assert.equal(await interval(page).inputValue(), "off");
  assert.equal(await versions(page).count(), 0);
  const api = page.waitForRequest((r) => r.url().endsWith("/api/backup?format=json"));
  await interval(page).selectOption("weekly");
  const request = await api;
  assert.equal(request.method(), "GET");
  const headers = await request.allHeaders();
  assert(headers[ownerHeader.toLowerCase()] && headers["x-journal-session"]);
  await versions(page).first().getByText(/定期/).waitFor();
  await versions(page).first().getByRole("button", { name: "预览恢复" }).click();
  await page
    .locator(".restore-preview")
    .getByText(/无效 0 条/)
    .waitFor();
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
}

export async function checkBackupLogout(page: Page) {
  assert.equal(new URL(page.url()).hostname, "127.0.0.1");
  const count = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("bangumi-journal-backups");
      req.onerror = () => reject(req.error);
      req.onsuccess = () => resolve(req.result);
    });
    const entries = await new Promise<IDBValidKey[]>((resolve, reject) => {
      const keys = db.transaction("history").objectStore("history").getAllKeys();
      keys.onerror = () => reject(keys.error);
      keys.onsuccess = () => resolve(keys.result);
    });
    db.close();
    return entries.filter((k) => String(k).startsWith("account/")).length;
  });
  assert.equal(count, 0);
}
