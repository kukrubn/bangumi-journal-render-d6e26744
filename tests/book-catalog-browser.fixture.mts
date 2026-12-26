import assert from "node:assert/strict";
import type { Page, Route } from "playwright-core";
import { catalogCacheName } from "../src/lib/domain/catalog-cache.ts";

// A fresh guest shelf. Only intercept the local app; no outside service is needed.
export async function checkBookCatalog(page: Page) {
  const url = new URL(page.url());
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/guest");
  assert.equal(url.hash, "#novel");
  const title = "时雨书店",
    id = "31VMWPxMud2vQfpVcDZq72";
  const readingUrl = "https://reading.example.org/book/36?token=private-reading-token";
  const source = "https://neodb.social/book/" + id;
  const calls: string[] = [];
  const dialog = page.getByRole("dialog");
  const field = (name: string) => dialog.locator('[name="' + name + '"]');
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true }).filter({ visible: true }).first();
  const click = (name: string) => button(name).click();
  const fits = async () =>
    assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  const open = async () => {
    await click("搜索导入");
    await click("联合搜索");
    await dialog.getByLabel("书名、ID 或链接").fill(title);
    await click("搜索");
  };
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  let neo = 0;
  const pattern = "**/api/guest/catalog/books?*";
  const handle = async (route: Route) => {
    const req = route.request();
    const params = new URL(req.url()).searchParams;
    assert.equal(req.headers().referer, undefined);
    assert.equal(params.get("kind"), "novel");
    assert(!req.url().includes("private-reading-token"));
    const provider = params.get("provider")!;
    calls.push(provider);
    const refresh = params.get("refresh") === "1";
    assert.equal(params.get("q"), refresh ? id : title);
    if (refresh) assert.equal(provider, "neodb");
    if (provider === "neodb" && ++neo === 1) {
      await gate;
      await route.fulfill({ status: 502, json: { error: "目录维护中" } });
      return;
    }
    const book = { title, author: "夏川", original: "しぐれ書店" };
    const hit =
      provider === "bangumi"
        ? { label: "小说系列", url: "https://bgm.tv/subject/12", seed: { ...book, bangumiId: 12 } }
        : {
            label: "图书",
            url: source,
            seed: {
              ...book,
              url: source,
              neodbId: id,
              ...(refresh ? { title: "时雨书店·新版", author: "夏川露", tags: ["目录标签"] } : {}),
            },
          };
    await route.fulfill({ json: { items: [hit], more: false } });
  };
  await page.route(pattern, handle);
  try {
    await open();
    const choose = "选择 " + title;
    await button(choose).waitFor();
    await dialog
      .locator(".bc-status")
      .filter({ hasText: "NeoDB" })
      .filter({ hasText: "搜索中" })
      .waitFor();
    release();
    await click("重试 NeoDB");
    await button("使用 NeoDB 资料").waitFor();
    assert.equal(calls.filter((x) => x === "bangumi").length, 1);
    assert.equal(neo, 2);
    assert.equal(await dialog.locator(".bc-results li").count(), 1);
    await fits();
    await click("关闭");
    await page.reload();
    await button("搜索导入").waitFor();
    await page.context().setOffline(true);
    await page.waitForFunction(() => !navigator.onLine);
    await open();
    await button("使用 NeoDB 资料").waitFor();
    assert.equal(
      await dialog
        .locator(".bc-status")
        .filter({ hasText: "本机缓存" })
        .filter({ hasText: "离线" })
        .count(),
      2,
    );
    await click("使用 NeoDB 资料");
    await click(choose);
    assert.equal(await field("url").inputValue(), source);
    assert.equal(calls.length, 3);
    await page.context().setOffline(false);
    await field("url").fill(readingUrl);
    await field("chapter").fill("7");
    await field("tags").fill("我的标签");
    await field("review").fill("留在书架里的文字");
    await click("保存小说");
    await dialog.waitFor({ state: "hidden" });
    await page.reload();
    await click("编辑 " + title);
    await click("刷新资料");
    await dialog.getByLabel("采用作者").check();
    await fits();
    await click("填入所选资料");
    assert.equal(await field("author").inputValue(), "夏川露");
    assert.equal(await field("title").inputValue(), title);
    await click("保存小说");
    await dialog.waitFor({ state: "hidden" });
    await page.reload();
    await click("编辑 " + title);
    for (const [key, value] of Object.entries({
      author: "夏川露",
      chapter: "7",
      url: readingUrl,
      review: "留在书架里的文字",
      tags: "我的标签",
    }))
      assert.equal(await field(key).inputValue(), value);
    const cache = await page.evaluate((key) => localStorage.getItem(key), catalogCacheName);
    assert(cache && !cache.includes("private-reading-token") && !cache.includes("我的标签"));
    await click("取消");
    await click("搜索导入");
    await click("清除缓存");
    await dialog.getByText("已清除本机的目录缓存").waitFor();
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), catalogCacheName), null);
    await click("关闭");
  } finally {
    release();
    await page.context().setOffline(false);
    await page.unroute(pattern, handle);
  }
}
