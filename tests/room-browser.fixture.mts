import assert from "node:assert/strict";
import type { Page } from "playwright-core";

export async function checkRoom(page: Page, origin: string) {
  assert.equal(new URL(origin).hostname, "127.0.0.1");
  const home = origin + "/guest";
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true }).filter({ visible: true }).first();
  const entrance = page.locator(".entrance");
  const field = (name: string) => page.getByRole("dialog").locator('[name="' + name + '"]');
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(home);
  await page.locator(".room-scene img").evaluate((img: HTMLImageElement) => img.decode());
  assert.equal(await page.locator(".room-target:visible").count(), 5);
  const scene = page.locator(".room-scene");
  const light = await scene.getAttribute("data-light");
  await page.locator(".room-lamp").click();
  assert.notEqual(await scene.getAttribute("data-light"), light);
  await page.locator(".room-cat").click();
  await page.locator(".room-tip-cat").waitFor();
  await page.locator(".room-cat-stretch").waitFor({ state: "attached" });
  await page.locator(".room-tv").click();
  await entrance.locator(".crt-beam").waitFor({ state: "attached" });
  await button("跳过入场动画").evaluate((el: HTMLElement) => el.click());
  await entrance.waitFor({ state: "detached" });
  await button("兴趣空间").click();
  await page.locator(".room-tv").click();
  await page.locator(".entrance.fast").waitFor({ state: "attached" });
  await entrance.waitFor({ state: "detached" });
  await button("兴趣空间").click();
  await page.locator(".room-rack").click();
  await entrance.locator(".ink-burst").waitFor({ state: "attached" });
  await entrance.waitFor({ state: "detached" });

  // No requests to an external catalogue during CI, including the detail lookup.
  const queries: string[] = [];
  await page.route("**/api/guest/catalog/books?*", async (route) => {
    const q = new URL(route.request().url()).searchParams;
    queries.push(q.get("q") ?? "");
    await route.fulfill({
      json: {
        items: [
          {
            seed: {
              title: "测试漫画",
              bangumiId: 305429,
              latestChapter: queries.length > 2 ? 42 : 20,
              format: "jp_manga",
              kind: "manga",
              author: q.has("title") ? null : "海风",
            },
            label: "漫画系列",
            url: "https://bgm.tv/subject/305429",
          },
        ],
        more: false,
      },
    });
  });
  await button("搜索导入").click();
  await page.getByLabel("书名、ID 或链接").fill("测试漫画");
  await button("搜索").click();
  await button("选择 测试漫画").click();
  assert.equal(await field("author").inputValue(), "海风");
  assert.deepEqual(queries, ["测试漫画", "305429"]);
  await button("保存漫画").click();
  await page.getByRole("article", { name: "测试漫画", exact: true }).waitFor();

  await button("追更设置 测试漫画").click();
  await page.getByLabel("进入追更或养书中心时自动核对").check();
  await button("采用 42 话").click();
  assert.equal(await field("latestChapter").inputValue(), "42");
  await button("保存设置").click();
  assert.equal(queries.length, 3);

  await button("兴趣空间").click();
  await page.locator(".room-book").click();
  await entrance.locator(".bound-book").waitFor({ state: "attached" });
  // Sample the real CSS animations synchronously, before the skip timer unmounts them.
  const spreads = await entrance.evaluate((frame) => {
    const animations = frame.getAnimations({ subtree: true });
    const book = frame.querySelector(".bound-book")!;
    const hinge = book.querySelector(".folio-fold")!;
    const sample = (time: number) => {
      for (const animation of animations) animation.currentTime = time;
      const box = frame.getBoundingClientRect();
      const left = book.querySelector(":scope > .verso")!.getBoundingClientRect();
      const right = book.querySelector(":scope > .recto")!.getBoundingClientRect();
      const spine = box.left + box.width / 2;
      return {
        turn: getComputedStyle(hinge).transform,
        flush:
          box.width > 0 &&
          box.height > 0 &&
          Math.abs(left.left - box.left) < 1 &&
          Math.abs(right.right - box.right) < 1 &&
          Math.abs(left.right - spine) < 1 &&
          Math.abs(right.left - spine) < 1 &&
          [left, right].every(
            (side) => Math.abs(side.top - box.top) < 1 && Math.abs(side.bottom - box.bottom) < 1,
          ),
      };
    };
    const times = [0, 330, 850];
    const phone = times.map(sample);
    frame.style.width = "960px";
    const wide = times.map(sample);
    frame.style.removeProperty("width");
    return [phone, wide];
  });
  for (const spread of spreads) {
    assert.ok(
      spread.every((s) => s.flush),
      "书脊须居中且书页应始终铺满入场区域",
    );
    assert.equal(new Set(spread.map((s) => s.turn)).size, 3, "书页应从右向左翻过书脊");
  }
  await entrance.waitFor({ state: "detached" });
  await button("搜索导入").click();
  await page.getByLabel("书名、ID 或链接").fill("N1234Ab");
  await button("补录").click();
  assert.equal(await field("url").inputValue(), "https://ncode.syosetu.com/n1234ab/");
  assert.equal(await field("format").inputValue(), "jp_web");
  assert.equal(queries.length, 3);
  await button("取消").click();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await button("漫画").click();
  await page.locator(".reading-manga").waitFor();
  assert.equal(await entrance.count(), 0);
  await page.goto(home + "/settings");
  await page.getByLabel("书房光线").selectOption("night");
  await page.getByLabel("窗外季节").selectOption("winter");
  await page.getByLabel("默认启动板块").selectOption("novel");
  await page.getByLabel("入场动画").selectOption("off");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(home);
  await page.locator(".reading-novel").waitFor();
  assert.equal(await entrance.count(), 0);
  await button("兴趣空间").click();
  await page.locator('.room-scene[data-light="night"]').waitFor();
  await page.locator(".room-stats").click();
  await page.locator(".dashboard-head").waitFor();
  await page.goto(home + "#room");
  await page.locator(".room-date").click();
  await page.waitForURL(home + "/calendar");
}
