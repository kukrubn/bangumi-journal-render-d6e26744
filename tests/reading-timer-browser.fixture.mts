import assert from "node:assert/strict";
import type { Page } from "playwright-core";

// A fresh guest profile on the test server. Fix only Date.now, leaving Playwright,
// requestAnimationFrame and browser timers running normally between user actions.
export async function checkTimer(page: Page) {
  const url = new URL(page.url());
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/guest");
  assert.equal(url.hash, "#novel");
  const title = "潮声未歇";
  const note = "这一章终于解开了纸船的秘密";
  const dialog = page.getByRole("dialog");
  const field = (name: string) => dialog.locator('[name="' + name + '"]');
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true }).filter({ visible: true }).first();
  const click = async (name: string) => button(name).click();
  const submit = async (name: string) => {
    await dialog.getByRole("button", { name, exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
  };
  const pending = page.locator(".timer-pending button").filter({ hasText: title });
  const show = () => click("记进度 " + title);
  const start = Date.now();
  const at = (seconds: number) => page.clock.setFixedTime(start + seconds * 1000);
  const assertFits = async () => {
    assert(
      await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      "timer dialog overflow",
    );
  };
  await page.locator(".reading-novel .reading-empty").waitFor();
  await click("手动添加");
  await field("title").fill(title);
  await field("chapter").fill("386");
  await submit("保存小说");
  await show();
  await dialog.getByText("计时设置", { exact: true }).click();
  await dialog.getByLabel("每日阅读目标").selectOption("30");
  await dialog.getByText("计时设置", { exact: true }).click();
  await at(0);
  await click("开始计时");
  await at(72);
  await click("暂停");
  await dialog.getByText("00:01:12", { exact: true }).waitFor();
  await submit("关闭");
  await pending.waitFor();
  await at(3672);
  await page.reload();
  await pending.getByText("已暂停", { exact: true }).waitFor();
  await pending.getByText("00:01:12", { exact: true }).waitFor();
  await pending.click();
  await dialog.getByText("计时设置", { exact: true }).click();
  assert.equal(await dialog.getByLabel("每日阅读目标").inputValue(), "30");
  await dialog.getByText("计时设置", { exact: true }).click();
  await at(3672);
  await click("继续计时");
  await at(3852);
  await click("结束阅读");
  await dialog.getByText("本次阅读总结", { exact: true }).waitFor();
  assert.equal(await field("minutes").inputValue(), "4");
  await field("minutes").fill("42");
  await field("chapter").fill("392");
  await field("wordsPerChapter").fill("3000");
  const totals = dialog.locator(".reader-totals");
  await totals.getByText("约 18,000 字", { exact: true }).waitFor();
  await totals.getByText("约 429 字/分钟", { exact: true }).waitFor();
  await field("reflection").fill(note);
  await assertFits();
  await submit("保存进度");
  await pending.waitFor({ state: "detached" });
  await click("笔记 " + title);
  await dialog.getByText(note, { exact: true }).waitFor();
  await submit("关闭");
  await click("编辑 " + title);
  assert.equal(
    await field("words").inputValue(),
    "0",
    "an estimate must not become an actual count",
  );
  assert.equal(await field("minutes").inputValue(), "42");
  await submit("取消");

  await show();
  assert.equal(await field("wordsPerChapter").inputValue(), "3000");
  await click("番茄钟 · 25 分钟");
  await click("开始计时");
  await dialog.getByText("00:25:00", { exact: true }).waitFor();
  await submit("关闭");
  await at(3852 + 3600);
  await pending.getByText("待保存", { exact: true }).waitFor();
  await pending.click();
  await dialog.getByText("番茄钟已完成", { exact: true }).waitFor();
  assert.equal(await field("minutes").inputValue(), "25");
  await field("chapter").fill("393");
  await field("words").fill("5000");
  await totals.getByText("200 字/分钟", { exact: true }).waitFor();
  await submit("保存进度");
  await pending.waitFor({ state: "detached" });
  await page.reload();
  await click("编辑 " + title);
  assert.equal(await field("words").inputValue(), "5000");
  assert.equal(await field("chapter").inputValue(), "393");
  assert.equal(await field("minutes").inputValue(), "67");
  await submit("取消");
}
