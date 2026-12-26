import assert from "node:assert/strict";
import type { Page } from "playwright-core";

// This is a fresh guest context with no credentials and no remote catalogue calls.
export async function checkCenter(page: Page) {
  const here = new URL(page.url());
  assert.equal(here.hostname, "127.0.0.1");
  assert.equal(here.pathname, "/guest");
  await page.emulateMedia({ reducedMotion: "reduce" });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true }).filter({ visible: true }).first();
  const dialog = page.getByRole("dialog");
  const field = (name: string) => dialog.locator('[name="' + name + '"]');
  const save = async (name: string) => {
    await dialog.getByRole("button", { name, exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
  };
  const fits = async () => {
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    if (await dialog.count())
      assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  };
  const manga = "七日书店",
    novel = "林中来信";
  await page.locator(".reading-manga").waitFor();
  await button("手动添加").click();
  await field("title").fill(manga);
  await field("chapter").fill("12.5");
  await field("totalChapters").fill("50");
  await field("latestChapter").fill("15");
  await field("totalVolumes").fill("10");
  await save("保存漫画");
  await button(manga + " +1话").click();
  await page.locator('.reading-card progress[value="13"]').waitFor();
  await button("追更设置 " + manga).click();
  await field("cadence").selectOption("biweekly");
  await field("goal").fill("3");
  assert.equal(await dialog.locator(".serial-weekdays button").count(), 7);
  await fits();
  await save("保存设置");
  await button("追更中心").click();
  const row = page.locator(".serial-item");
  await row.getByText(/2 \/ 3 话/).waitFor();
  await row.getByText(/预计 .* 达标/).waitFor();
  await button("追更设置 " + manga).click();
  await dialog.getByRole("button", { name: "更新一话" }).click();
  await save("保存设置");
  await row.getByText(/已攒够/).waitFor();
  await page
    .locator(".serial-chips")
    .getByRole("button", { name: /待读.*1/ })
    .click();
  await row.waitFor();
  await fits();
  await button("实体书柜").click();
  assert.equal(await page.locator(".spine-copy").count(), 10);
  await page.locator(".spine-copy").first().click();
  await field("owned").check();
  await field("status").selectOption("reading");
  await field("page").fill("42");
  await field("pages").fill("150");
  await field("rating").selectOption("9");
  await field("review").fill("看到登场");
  await fits();
  await save("保存分卷");
  await page.getByLabel(/仅看持有/).check();
  assert.equal(await page.locator(".spine-copy").count(), 1);
  await page.locator(".spine-copy").first().click();
  assert.equal(await field("page").inputValue(), "42");
  assert.equal(await field("rating").inputValue(), "9");
  await field("status").selectOption("completed");
  await field("sync").check();
  await save("保存分卷");
  await button("卡片").click();
  await page.locator(".reading-card").getByText("1 / 10 卷", { exact: true }).waitFor();
  await button("分卷 " + manga).click();
  await button("新增分卷").click();
  await field("kind").selectOption("extra");
  await field("label").fill("卷末特典");
  await field("status").selectOption("completed");
  await save("保存分卷");
  await page.reload();
  await button("分卷 " + manga).click();
  await dialog.getByText(/番外和特别篇已读 1 \/ 1 篇/).waitFor();
  await button("编辑分卷 卷末特典").click();
  await button("删除分卷").click();
  await save("确认删除");
  await page.locator(".reading-card").getByText("1 / 10 卷", { exact: true }).waitFor();
  await page.locator(".media-tabs").getByRole("button", { name: "小说", exact: true }).click();
  await button("手动添加").click();
  await field("title").fill(novel);
  await field("chapter").fill("80");
  await field("latestChapter").fill("90");
  await save("保存小说");
  await button(novel + " +1章").click();
  await page.locator(".reading-resume .study-history").waitFor();
  await button("养书中心").click();
  await button("追更设置 " + novel).click();
  await field("goalUnit").selectOption("words");
  await field("goal").fill("18000");
  await field("wordsPerChapter").fill("2000");
  await save("保存设置");
  await row.getByText(/18,000 \/ 18,000/).waitFor();
  await fits();
  await page.setViewportSize({ width: 1280, height: 844 });
  await fits();
}
