import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import type { Reply } from "../src/lib/domain/shelf-sync.ts";
import { editBook, newBook, type BookAction } from "../src/lib/domain/reading.ts";
import { emptyExtra } from "../src/lib/domain/reading-extra.ts";
import { blank } from "../src/lib/domain/reading-bookcase.ts";
import { checkSyncedCovers } from "./reading-cover-browser.fixture.mts";

// Two independent browser contexts signed into the same temporary member.
// Run before the phone logs out and switches to the administrator.
export async function checkReadingSync(desktop: Page, mobile: Page, admin: Page) {
  const { origin, hostname } = new URL(mobile.url());
  assert.equal(hostname, "127.0.0.1");
  assert(desktop.url() === "about:blank" || new URL(desktop.url()).origin === origin);
  assert.notEqual(desktop.context(), mobile.context());
  const name = "月台两端";
  const library = origin + "/library";
  const full = async (page: Page) => {
    const response = await page.request.get(origin + "/api/library/sync");
    assert.equal(response.status(), 200);
    const { owner, delta } = (await response.json()) as Reply;
    assert.equal(delta.kind, "full");
    return { uid: owner.uid, shelf: delta, books: delta.organizer?.books ?? [] };
  };
  const initial = await full(desktop);
  assert.equal((await full(mobile)).uid, initial.uid);
  assert.equal(initial.books.length, 0);
  const button = (p: Page, label: string) =>
    p.getByRole("button", { name: label, exact: true }).filter({ visible: true }).first();
  const status = (p: Page, label = "已同步") =>
    p.locator(".sync-label:visible").filter({ hasText: label }).waitFor();
  const progress = (p: Page, chapter: number) =>
    p
      .getByRole("article", { name, exact: true })
      .locator('progress[value="' + chapter + '"]')
      .waitFor();
  const editor = desktop.getByRole("dialog");
  const field = (key: string) => editor.locator('[name="' + key + '"]');
  const save = async (label: string) => {
    await editor.getByRole("button", { name: label, exact: true }).click();
    await editor.waitFor({ state: "hidden" });
    await status(desktop);
  };
  const goToNovels = async (p: Page) => {
    // Navigating to a new fragment on an existing document alone may not reload its data.
    await p.goto(library + "#novel");
    await p.reload();
    await p.locator(".reading-novel:visible").waitFor();
    await status(p);
  };

  await goToNovels(desktop);
  await button(desktop, "手动添加").click();
  await field("title").fill(name);
  await field("chapter").fill("2");
  await field("totalChapters").fill("20");
  await save("保存小说");
  await progress(desktop, 2);

  // An older client sends only series and reminders. Its save cannot clear books.
  const created = await full(desktop);
  const other = await full(admin);
  assert.notEqual(other.uid, created.uid);
  assert.equal(other.books.length, 0);
  const legacySave = (version: number | null) =>
    desktop.request.patch(origin + "/api/library/organizer", {
      headers: { "X-Journal-Owner": created.uid },
      data: {
        version,
        organizer: {
          series: created.shelf.organizer!.series,
          reminders: created.shelf.organizer!.reminders,
        },
      },
    });
  // A reading change no longer increments the unrelated settings version.
  assert.equal(created.shelf.settingsVersion, initial.shelf.settingsVersion);
  assert.equal((await legacySave(created.shelf.settingsVersion)).status(), 200);
  assert.equal((await legacySave(created.shelf.settingsVersion)).status(), 409);
  assert.deepEqual((await full(desktop)).books, created.books);
  await goToNovels(mobile);
  await progress(mobile, 2);
  await mobile.waitForFunction(() => !!navigator.serviceWorker.controller);

  // Local acknowledgements must survive a process-equivalent reload even with no network.
  const advanceOffline = async (chapter: number) => {
    await mobile.context().setOffline(true);
    await status(mobile, "离线浏览");
    await button(mobile, name + " +1章").click();
    await progress(mobile, chapter);
    await status(mobile, "离线 · 1 项待传");
  };
  try {
    // Two notes originating on the same version survive independently.
    const annotate = async (p: Page, body: string) => {
      await button(p, "笔记 " + name).click();
      const modal = p.getByRole("dialog");
      await modal.locator('[name="body"]').fill(body);
      await modal.getByRole("button", { name: "保存笔记", exact: true }).click();
      await modal.waitFor({ state: "hidden" });
    };
    await mobile.context().setOffline(true);
    await status(mobile, "离线浏览");
    await annotate(mobile, "离线摘录");
    await status(mobile, "离线 · 1 项待传");
    await annotate(desktop, "桌面笔记");
    await status(desktop);
    const outgoing = mobile.waitForRequest(
      (r) =>
        r.method() === "POST" &&
        r.url().includes("/api/library/sync") &&
        !!r.postDataJSON().action?.noteChange,
    );
    await mobile.context().setOffline(false);
    assert.equal((await outgoing).postDataJSON().action.book, null);
    await status(mobile);
    const notes = (await full(mobile)).books[0].notes;
    assert.deepEqual(notes.map((n) => n.body).sort(), ["离线摘录", "桌面笔记"].sort());
    await desktop.reload();
    await status(desktop);
    await advanceOffline(3);
    const offline = await mobile.reload();
    assert(offline?.fromServiceWorker());
    await progress(mobile, 3);
    await status(mobile, "离线 · 1 项待传");
    assert.equal((await full(desktop)).books[0].chapter, 2);
    await mobile.context().setOffline(false);
    await status(mobile);
    await desktop.reload();
    await progress(desktop, 3);
    await status(desktop);
    const synced = (await full(desktop)).books[0];
    assert.equal(synced.chapter, 3);
    assert.equal(
      synced.events.reduce((n, e) => n + e.chapters, 0),
      1,
    );

    // Both edits originate from chapter 3. The stale outbox item may be inspected,
    // but it must not replace the newer chapter and its associated reading history.
    await advanceOffline(4);
    await button(desktop, "记进度 " + name).click();
    await field("chapter").fill("9");
    await field("words").fill("2200");
    await save("保存进度");
    await progress(desktop, 9);
    const latest = (await full(desktop)).books[0];
    assert.equal(latest.chapter, 9);
    assert.equal(latest.words, 2200);
    assert.equal(
      latest.events.reduce((n, e) => n + e.chapters, 0),
      7,
    );
    assert.notEqual(synced.revision, latest.revision);

    await mobile.context().setOffline(false);
    await status(mobile, "同步冲突");
    const notice = mobile.locator(".sync-notice.conflict:visible");
    await notice.locator("summary").click();
    const local = JSON.parse(await notice.getByLabel("本机阅读记录").inputValue());
    assert.equal(local.id, latest.id);
    assert.equal(local.chapter, 4);
    await progress(mobile, 9);
    assert.deepEqual((await full(desktop)).books, [latest]);
    mobile.once("dialog", (d) => void d.accept());
    await button(mobile, "保留云端记录").click();
    await status(mobile);
    await mobile.reload();
    await progress(mobile, 9);
    await status(mobile);
    assert.deepEqual((await full(mobile)).books, [latest]);

    await checkSyncedCovers(desktop, mobile, name);
    const restored = (await full(mobile)).books[0];
    assert.equal(restored.customCover, undefined);
    assert.equal(restored.chapter, latest.chapter);
    assert.deepEqual(restored.events, latest.events);
    assert.deepEqual(restored.notes, latest.notes);

    await button(desktop, "编辑 " + name).click();
    await editor.getByRole("button", { name: "删除", exact: true }).click();
    await save("确认删除");
    await mobile.reload();
    await mobile.locator(".reading-novel .reading-empty:visible").waitFor();
    await status(mobile);
    const after = await full(mobile);
    assert.deepEqual(after.books, []);
    assert.deepEqual(after.shelf.entries, initial.shelf.entries);
    assert.deepEqual(after.shelf.organizer?.series, initial.shelf.organizer?.series);
    assert.deepEqual(after.shelf.organizer?.reminders, initial.shelf.organizer?.reminders);

    // Two independent rejected creates. Retrying the second must not resume or
    // discard the first. The queue and the original action id survive a reload.
    const attempts = new Map<string, string>();
    await desktop.route("**/api/library/sync*", async (route) => {
      const req = route.request();
      const action = req.method() === "POST" ? req.postDataJSON()?.action : undefined;
      const key = action?.book?.title;
      if (key?.startsWith("暂存") && action.expected === null) {
        if (!attempts.has(key)) {
          attempts.set(key, action.id);
          await route.fulfill({ status: 422, json: { error: "书目待核对" } });
          return;
        }
        assert.equal(action.id, attempts.get(key));
      }
      await route.fallback();
    });
    const groups = desktop.getByLabel("未同步记录").filter({ visible: true }).first();
    for (const key of ["暂存甲", "暂存乙"]) {
      await button(desktop, "手动添加").click();
      await field("title").fill(key);
      await button(desktop, "保存小说").click();
      await groups.waitFor();
      await desktop.waitForFunction(
        (k) =>
          Array.from(document.querySelectorAll(".sync-notice option")).some((el) =>
            el.textContent?.includes(k),
          ),
        key,
      );
    }
    await desktop.reload();
    await groups.selectOption({ index: 1 });
    await button(desktop, "重试此组").click();
    await desktop.getByRole("article", { name: "暂存乙", exact: true }).waitFor();
    await desktop.waitForFunction(
      () => document.querySelector(".sync-notice select")?.childElementCount === 1,
    );
    desktop.once("dialog", (d) => void d.accept());
    await button(desktop, "保留云端记录").click();
    await status(desktop);
    assert.deepEqual(
      (await full(mobile)).books.map((b) => b.title),
      ["暂存乙"],
    );
    await button(desktop, "编辑 暂存乙").click();
    await editor.getByRole("button", { name: "删除", exact: true }).click();
    await save("确认删除");

    // The owner-scoped RPC must preserve cabinet/volume data across devices
    // and reject older offline queue entries that would silently drop them.
    const write = async (action: BookAction) =>
      desktop.request.post(origin + "/api/library/sync?reading=2", {
        headers: { "X-Journal-Owner": initial.uid },
        data: { cursor: null, action },
      });
    const draft = { ...newBook("novel"), title: "卷册验收" };
    const creation = editBook(undefined, {
      ...draft,
      extra: {
        ...emptyExtra(),
        cabinets: [{ name: "东窗", position: 4 }],
        volumes: [
          {
            ...blank(draft, 1),
            id: crypto.randomUUID(),
            owned: true,
            priceCents: 1250,
            edition: "限定版",
            spineText: "春",
          },
        ],
      },
    });
    assert.equal((await write(creation)).status(), 200);
    const first = (await full(mobile)).books[0];
    assert.deepEqual(first.extra, creation.book?.extra);
    assert.equal((await full(admin)).books.length, 0);
    const legacy = editBook(first, { ...first, extra: emptyExtra() });
    delete legacy.studioAware;
    assert.equal((await write(legacy)).status(), 409);
    const advance = editBook(first, { ...first, chapter: 1 });
    assert.equal((await write(advance)).status(), 200);
    const second = (await full(mobile)).books[0];
    assert.equal(second.extra?.volumes[0].priceCents, 1250);
    assert.deepEqual(second.extra?.cabinets, first.extra?.cabinets);
    assert.equal((await write(editBook(second, null))).status(), 200);

    // Restore a failed v1.4 create without making users discard their only local copy.
    const title = "妹妹人生",
      url = "https://neodb.social/book/31VMWPxMud2vQfpVcDZq72";
    const seed = {
      title,
      original: "いもーとらいふ",
      author: "入間人間",
      format: "other",
      cover:
        "https://neodb.social/m/item/bangumi/2025/11/24/d87cda1a-1a0d-4280-9c4f-918495759df0.jpg",
      url,
      tags: [],
    };
    await desktop.route(
      "**/api/guest/catalog/books?*",
      async (route) => {
        const params = new URL(route.request().url()).searchParams;
        assert.equal(params.get("q"), title);
        assert.equal(params.get("provider"), "neodb");
        await route.fulfill({
          json: { items: [{ url, seed, label: "图书 · 2016" }], more: false },
        });
      },
      { times: 1 },
    );
    let originalId: string | undefined;
    await desktop.route("**/api/library/sync*", async (route) => {
      const req = route.request();
      if (req.method() === "POST" && req.postDataJSON()?.action?.book?.title === title) {
        const action = req.postDataJSON().action;
        if (!originalId) {
          originalId = action.id;
          await route.fulfill({
            status: 422,
            json: { error: "提交的数据不符合数据库约束，请检查字段" },
          });
          return;
        }
        assert.equal(action.id, originalId);
      }
      await route.fallback();
    });
    await button(desktop, "搜索导入").click();
    await button(desktop, "NeoDB").click();
    await editor.getByLabel("书名、ID 或链接").fill(title);
    await editor.getByRole("button", { name: "搜索", exact: true }).click();
    await button(desktop, "选择 " + title).click();
    await button(desktop, "保存小说").click();
    await button(desktop, "重试导入").waitFor();
    assert.equal((await full(mobile)).books.length, 0);
    await desktop.reload();
    await button(desktop, "重试导入").click();
    await desktop.getByRole("article", { name: title, exact: true }).waitFor();
    await status(desktop);
    const imported = (await full(mobile)).books;
    assert.equal(imported.length, 1);
    assert.equal(imported[0].revision, originalId);
    for (const k of ["title", "original", "author", "cover", "url"] as const)
      assert.equal(imported[0][k], seed[k]);
    await button(desktop, "编辑 " + title).click();
    await editor.getByRole("button", { name: "删除", exact: true }).click();
    await save("确认删除");
    assert.deepEqual((await full(mobile)).books, []);
  } finally {
    await mobile.context().setOffline(false);
  }
  for (const p of [desktop, mobile]) {
    await p
      .locator(".media-tabs:visible")
      .getByRole("button", { name: "番剧", exact: true })
      .click();
    await p.waitForURL(library + "#anime");
  }
}
