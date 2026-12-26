import assert from "node:assert/strict";
import type { Page } from "playwright-core";

// An isolated guest, already at the manga shelf. No catalogue or real image requests.
export async function checkBookcase(page: Page) {
  const url = new URL(page.url());
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/guest");
  const btn = (name: string) =>
    page.getByRole("button", { name, exact: true }).filter({ visible: true }).first();
  const modal = page.locator(".modal");
  const field = (name: string) => modal.locator('[name="' + name + '"]');
  const room = page.locator(".spine-room");
  const rows = room.locator(":scope > .spine-wood > section");
  const done = async (name: string) => {
    await btn(name).click();
    await modal.waitFor({ state: "hidden" });
  };
  const fits = async () => {
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    if (await modal.count())
      assert(await modal.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  };
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.locator(".reading-manga").waitFor();
  const first = "春日藏书",
    second = "雨中藏书";
  for (const title of [first, second]) {
    await btn("手动添加").click();
    await field("title").fill(title);
    await field("totalVolumes").fill("5");
    await done("保存漫画");
  }
  await btn("实体书柜").click();
  for (const title of [first, second]) {
    await btn("归柜 " + title).click();
    await field("cabinet-0").fill("珍藏");
    await field("position-0").fill(title === first ? "2" : "7");
    if (title === first) {
      await btn("再放入一个书柜").click();
      await field("cabinet-1").fill("借阅");
    }
    await fits();
    await done("保存书柜");
  }
  await page.getByLabel("选择实体书柜").selectOption("珍藏");
  await rows.first().locator(".spine-top").getByText(first, { exact: true }).waitFor();
  await rows.first().locator(".spine-copy").nth(1).click();
  assert.equal(await page.locator(".spine-flight").count(), 0);
  await field("owned").check();
  await modal.locator(".case-cost summary").click();
  await field("price").fill("23.90");
  await field("boughtOn").fill("2025-12-09");
  await field("channel").fill("旧书铺");
  await field("edition").fill("珍藏版");
  await modal.locator(".spine-design summary").click();
  await field("spineText").fill("春日");
  await btn("使用颜色 #ffeac1").click();
  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 80;
    canvas.height = 320;
    return canvas.toDataURL("image/png").split(",")[1];
  });
  await field("spineFile").setInputFiles({
    name: "spine.png",
    mimeType: "image/png",
    buffer: Buffer.from(png, "base64"),
  });
  const preview = modal.locator(".sample-spine img");
  assert.deepEqual(
    await preview.evaluate(async (img: HTMLImageElement) => {
      await img.decode();
      return [img.naturalWidth, img.naturalHeight];
    }),
    [80, 320],
  );
  await fits();
  await done("保存分卷");
  await room.getByText("¥23.90", { exact: true }).waitFor();
  await room.getByText("花费 ¥23.90", { exact: true }).waitFor();
  await page.getByLabel("仅看缺卷").check();
  assert.equal(await rows.first().locator(".spine-copy").count(), 4);
  await page.getByLabel(/仅看持有/).check();
  assert.equal(await rows.count(), 1);
  await fits();
  await page.reload();
  await btn("实体书柜").click();
  await page.getByLabel("选择实体书柜").selectOption("借阅");
  assert.equal(await rows.count(), 1);
  const saved = rows.locator('.spine-copy[data-held="true"]');
  assert.equal(await saved.locator("b").innerText(), "春日");
  assert.match((await saved.locator("img").getAttribute("src"))!, /^data:image\/jpeg;base64,/);
  await saved.click();
  assert.equal(await field("price").inputValue(), "23.90");
  assert.equal(await field("spineColor").inputValue(), "#ffeac1");
  assert.equal(await field("edition").inputValue(), "珍藏版");
  assert.equal(await field("channel").inputValue(), "旧书铺");
  assert.equal(await field("boughtOn").inputValue(), "2025-12-09");
  await done("关闭");
  await btn("全屏展示").click();
  const screen = page.locator(".case-screen[open]");
  await screen.locator('.spine-copy[data-held="true"]').click();
  await screen.locator(".case-zoom .spine-jacket").waitFor();
  assert.equal(await screen.getByText(/23\.90|新增分卷|旧书铺/).count(), 0);
  await btn("收起封面").click();
  await btn("退出全屏展示").click();
  await screen.waitFor({ state: "detached" });
  await page.setViewportSize({ width: 1280, height: 844 });
  await fits();
  await btn("小说").click();
  await page.locator(".reading-novel").waitFor();
  await btn("手动添加").click();
  await field("title").fill("天台日记");
  await field("totalVolumes").fill("110");
  await done("保存小说");
  await btn("实体书柜").click();
  await btn("下一排").click();
  await rows.locator(".spine-copy").last().click();
  assert.equal(await field("label").inputValue(), "第 110 卷");
  await field("owned").check();
  await done("保存分卷");
  await rows.getByText(/缺 109 卷/).waitFor();
}
