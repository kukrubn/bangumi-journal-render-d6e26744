import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { checkGuestCovers } from "./reading-cover-browser.fixture.mts";

// The caller supplies an empty temporary guest profile on a loopback server.
// The external reading link is inspected, never followed.
export async function checkReading(page: Page) {
  const url = new URL(page.url());
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/guest");
  await page.emulateMedia({ reducedMotion: "reduce" });
  const tabs = page.locator(".media-tabs:visible");
  const dialog = page.getByRole("dialog");
  const field = (name: string) => dialog.locator('[name="' + name + '"]');
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true }).filter({ visible: true }).first();
  const submit = async (name: string) => {
    await dialog.getByRole("button", { name, exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
  };
  const shelf = page.locator(".reading-shelf:visible");
  const card = (name: string) => shelf.getByRole("article", { name, exact: true });
  const switchTo = async (name: string, hash: string) => {
    await tabs.getByRole("button", { name, exact: true }).click();
    await page.waitForURL(url.origin + "/guest#" + hash);
  };
  const fits = async () =>
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      "horizontal overflow on " + page.url(),
    );
  const anime = "灯塔动画",
    manga = "海风分镜",
    novel = "白鲸日记",
    revised = novel + "修订版";

  await switchTo("番剧", "anime");
  await button("手动添加").click();
  await field("title_cn").fill(anime);
  await field("total_episodes").fill("8");
  await submit("保存番剧");
  await button("进度加一 " + anime).click();
  await page.locator('.entry-card progress[value="1"]:visible').waitFor();

  await switchTo("漫画", "manga");
  await shelf.getByRole("button", { name: "手动添加" }).click();
  await field("title").fill(manga);
  await field("format").selectOption("kr_manga");
  await field("chapter").fill("12.5");
  await field("totalChapters").fill("18");
  await field("latestChapter").fill("16");
  await field("author").fill("海岸线");
  await field("tags").fill("奇幻，校园");
  await field("url").fill("https://example.test/comic/1");
  await dialog.locator("summary").filter({ hasText: "关联番剧" }).click();
  await field("animeId").selectOption({ label: anime });
  await submit("保存漫画");
  await card(manga).getByText(anime, { exact: true }).waitFor();
  assert.equal(
    await card(manga).getByRole("link").getAttribute("href"),
    "https://example.test/comic/1",
  );
  await button(manga + " +1话").click();
  await card(manga).locator('progress[value="13"]').waitFor();
  await button(manga + " +1卷").click();
  await card(manga)
    .getByText(/^1 卷$/)
    .waitFor();
  await button("笔记 " + manga).click();
  assert.match(await field("location").inputValue(), /13/);
  await field("location").fill("第 13 话末尾");
  await field("body").fill("这次分镜有伏笔");
  await submit("保存笔记");
  await shelf.getByLabel("搜索书架").fill("海岸线");
  await shelf.getByRole("button", { name: "筛选", exact: true }).click();
  await shelf.getByLabel("筛选分类").selectOption("jp_manga");
  await shelf.getByText("没有匹配的作品").waitFor();
  await shelf.getByLabel("筛选分类").selectOption("kr_manga");
  await shelf.getByLabel("筛选标签").selectOption("校园");
  await card(manga).waitFor();
  await fits();

  await switchTo("小说", "novel");
  await page.locator(".reading-novel:visible").waitFor();
  assert.equal(await card(manga).count(), 0);
  await shelf.getByRole("button", { name: "手动添加" }).click();
  await field("title").fill(novel);
  await field("format").selectOption("cn_web");
  await field("chapter").fill("20");
  await field("totalChapters").fill("26");
  await submit("保存小说");
  await button("记进度 " + novel).click();
  await field("chapter").fill("25");
  await field("minutes").fill("65");
  await field("words").fill("1000");
  await submit("保存进度");
  await card(novel).locator('progress[value="25"]').waitFor();
  await button(novel + " +1章").click();
  await dialog.getByRole("button", { name: "9", exact: true }).click();
  await submit("标为已读");
  await card(novel).getByText("已读", { exact: true }).waitFor();
  await button("编辑 " + novel).click();
  await field("title").fill(revised);
  await submit("保存小说");
  await card(revised).waitFor();
  await page.reload();
  await card(revised).waitFor();
  await button("编辑 " + revised).click();
  assert.equal(await field("chapter").inputValue(), "26");
  assert.equal(await field("rating").inputValue(), "9");
  assert.equal(await field("minutes").inputValue(), "65");
  assert.equal(await field("words").inputValue(), "1000");
  await submit("取消");
  await fits();
  await switchTo("漫画", "manga");
  await button("笔记 " + manga).click();
  await dialog.getByText("第 13 话末尾").waitFor();
  await dialog.getByText("这次分镜有伏笔").waitFor();
  await submit("关闭");
  assert.equal(await card(revised).count(), 0);
  await switchTo("番剧", "anime");
  await button("进度加一 " + anime).waitFor();
  assert.equal(await page.locator(".entry-card:visible").count(), 1);
  await page.locator('.entry-card progress[value="1"]:visible').waitFor();
  await tabs.getByRole("button", { name: "兴趣空间", exact: true }).click();

  await page.goto(url.origin + "/guest/dashboard");
  const stats = page.locator(".reading-stats:visible");
  await stats.getByLabel("足迹年份").waitFor();
  assert.equal(await stats.locator(".reading-months button").count(), 12);
  await stats
    .getByRole("button", { name: /月，活跃 [1-9]/ })
    .first()
    .click();
  const record = dialog.locator(".reading-month-body");
  await record.locator("time").first().waitFor();
  assert.match(await record.innerText(), /番剧 1 集/);
  assert.match(await record.innerText(), /漫画 1 话 \/ 1 卷/);
  assert.match(await record.innerText(), /小说 6 章 \/ 1,000 字 \/ 1 小时 5 分钟/);
  await submit("关闭");
  await button("漫画统计").click();
  await stats.locator(".reading-metrics").getByText("13 话", { exact: true }).waitFor();
  await stats.getByText("海岸线", { exact: true }).waitFor();
  await fits();
  await button("小说统计").click();
  await stats.locator(".reading-metrics").getByText("26 章", { exact: true }).waitFor();
  await stats.getByText(/均分 9\.0/).waitFor();
  await fits();
  await page.setViewportSize({ width: 1280, height: 844 });
  await fits();

  await page.goto(url.origin + "/guest#novel");
  await button("编辑 " + revised).click();
  await dialog.getByRole("button", { name: "删除", exact: true }).click();
  await submit("确认删除");
  await shelf.locator(".reading-empty").waitFor();
  await page.reload();
  await page.locator(".reading-novel .reading-empty").waitFor();
  await switchTo("漫画", "manga");
  await card(manga).locator('progress[value="13"]').waitFor();
  await fits();
  await checkGuestCovers(page, manga);
}
