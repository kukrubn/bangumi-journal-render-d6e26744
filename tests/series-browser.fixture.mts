import assert from "node:assert/strict";
import type { Page, Route } from "playwright-core";
import { normalizeSubject } from "../src/lib/domain/bangumi.ts";
import { relatedAnime } from "../src/lib/domain/series.ts";

// Called with a fresh guest context on the test server. Never contact Bangumi.
export async function checkSeries(page: Page) {
  const location = new URL(page.url());
  assert.equal(location.hostname, "127.0.0.1");
  assert.equal(location.pathname, "/guest");
  const first = { type: 2, id: 71001, name: "星舟", eps: 12 };
  const second = { type: 2, id: 71002, name: "星舟 第二季", eps: 8, relation: "续集" };
  const catalog = location.origin + "/api/guest/catalog/subjects/";
  const requests: string[] = [];
  const mock = async (route: Route) => {
    const path = route.request().url().slice(catalog.length);
    requests.push(path);
    if (path === "71001/related")
      return route.fulfill({ json: { subjects: relatedAnime([second], first.id) } });
    if (path === "71001" || path === "71002")
      return route.fulfill({
        json: { subject: normalizeSubject(path === "71001" ? first : second) },
      });
    await route.fulfill({ status: 404, json: { error: "Unexpected fixture URL" } });
  };
  await page.route(catalog + "**", mock);
  const start = async (name: string) =>
    page.getByRole("button", { name, exact: true }).filter({ visible: true }).first().click();
  const modal = page.getByRole("dialog");
  const click = (name: string) => modal.getByRole("button", { name, exact: true }).click();
  const names = modal.locator(".series-entry strong");
  const fits = async () =>
    assert(
      await modal.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      "series dialog overflow",
    );
  try {
    await start("从 Bangumi 导入");
    await click("ID / 链接");
    await modal.getByLabel("条目 ID 或链接").fill(String(first.id));
    await click("预览条目");
    await click("导入");
    await modal.waitFor({ state: "hidden" });
    await start("手动添加");
    await modal.locator('[name="title_cn"]').fill("终章");
    await modal.locator('[name="total_episodes"]').fill("1");
    await click("保存番剧");
    await modal.waitFor({ state: "hidden" });
    await start("我的系列");
    await modal.getByLabel("系列名称").fill("星海");
    await click("新建系列");
    const search = modal.getByLabel("搜索片单");
    await search.fill("星舟");
    assert.equal(await modal.locator(".series-option").count(), 1);
    await click("加入系列 星舟");
    await names.first().waitFor();
    await click("从片单添加");
    await click("加入系列 终章");
    await names.nth(1).waitFor();
    await click("查找续作 星舟");
    await modal.getByText("推荐续作", { exact: true }).waitFor();
    await fits();
    await click("加入系列 星舟 第二季");
    await modal.getByRole("button", { name: "已加入 星舟 第二季", exact: true }).waitFor();
    await click("查看系列");
    await names.nth(2).waitFor();
    assert.deepEqual(await names.allTextContents(), ["星舟", "星舟 第二季", "终章"]);
    assert.match(await modal.locator(".series-summary").innerText(), /0\/21 集/);
    await click("上移 终章");
    await names.nth(1).filter({ hasText: "终章" }).waitFor();
    await click("改名");
    await modal.getByLabel("系列名称").fill("星海纪行");
    await click("保存");
    await modal.getByText("星海纪行", { exact: true }).waitFor();
    await fits();
    await modal.locator(".series-summary").click();
    await names.first().waitFor({ state: "hidden" });
    await click("关闭");
    await page.reload();
    await start("我的系列");
    await modal.getByText("星海纪行", { exact: true }).click();
    await names.nth(2).waitFor();
    assert.deepEqual(await names.allTextContents(), ["星舟", "终章", "星舟 第二季"]);
    await click("从系列移除 终章");
    await names.nth(2).waitFor({ state: "hidden" });
    assert.deepEqual(await names.allTextContents(), ["星舟", "星舟 第二季"]);
    await click("解散系列");
    await click("确认解散");
    await modal.locator(".series-summary").waitFor({ state: "hidden" });
    await click("关闭");
    assert.equal(await page.locator(".entry-card").count(), 3);
    assert.equal(requests.filter((s) => s === "71002").length, 1);
    assert.equal(requests.filter((s) => s === "71001/related").length, 1);
  } finally {
    await page.unroute(catalog + "**", mock);
  }
}
