import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { MAX_COVER_BYTES, MAX_COVER_EDGE } from "../src/lib/domain/reading-cover.ts";
import { editBook } from "../src/lib/domain/reading.ts";
import { ownerHeader, type Reply } from "../src/lib/domain/shelf-sync.ts";

// Only use the loopback app and synthetic files. No filesystem or external image requests.
function covers(page: Page, title: string, guest: boolean) {
  const url = new URL(page.url());
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, guest ? "/guest" : "/library");
  const card = page.getByRole("article", { name: title, exact: true });
  const dialog = page.getByRole("dialog");
  const picker = dialog.locator('input[name="coverFile"]');
  const preview = dialog.locator(".book-cover-preview img");
  const click = (name: string) => dialog.getByRole("button", { name, exact: true }).click();
  async function edit() {
    await card.getByRole("button", { name: "编辑 " + title, exact: true }).click();
    await picker.waitFor({ state: "attached" });
  }
  async function synced() {
    if (!guest) await page.locator(".sync-label:visible").filter({ hasText: "已同步" }).waitFor();
  }
  async function save() {
    await click(guest ? "保存漫画" : "保存小说");
    await dialog.waitFor({ state: "hidden" });
    await synced();
  }
  async function verify(src: string | null) {
    // A newly loaded tab may briefly display a cached card before applying the server delta.
    await card.scrollIntoViewIfNeeded();
    await page.waitForFunction(
      ({ title, src }) => {
        const item = Array.from(document.querySelectorAll(".reading-card")).find(
          (el) => el.getAttribute("aria-label") === title,
        );
        if (!item) return false;
        const img = item.querySelector<HTMLImageElement>(".reading-cover img");
        return src
          ? img?.src === src && img.naturalWidth > 0
          : !img && !!item.querySelector(".reading-jacket");
      },
      { title, src },
    );
  }
  async function reopen(src: string | null) {
    await page.reload();
    await synced();
    await verify(src);
  }
  async function upload(color: string) {
    const png = await page.evaluate((fill) => {
      const canvas = document.createElement("canvas");
      canvas.width = 760;
      canvas.height = 980;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = fill;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      return canvas.toDataURL("image/png").split(",")[1];
    }, color);
    const previous = (await preview.count()) ? await preview.getAttribute("src") : null;
    await picker.setInputFiles({
      name: "fixture.png",
      mimeType: "image/png",
      buffer: Buffer.from(png, "base64"),
    });
    await page.waitForFunction((old) => {
      const img = document.querySelector<HTMLImageElement>(".book-cover-preview img");
      return (
        img &&
        img.src !== old &&
        img.src.startsWith("data:image/jpeg;base64,") &&
        img.naturalWidth > 0
      );
    }, previous);
    const { src, w, h } = await preview.evaluate((img: HTMLImageElement) => ({
      src: img.src,
      w: img.naturalWidth,
      h: img.naturalHeight,
    }));
    assert(w > 0 && h <= MAX_COVER_EDGE && Math.abs(w - (h * 5) / 7) <= 1);
    assert(Buffer.from(src.split(",")[1], "base64").length <= MAX_COVER_BYTES);
    return src;
  }
  return { edit, click, dialog, picker, preview, save, verify, reopen, upload };
}

// Reuse the manual manga after the regular guest assertions; leave its progress untouched.
export async function checkGuestCovers(page: Page, title: string) {
  const c = covers(page, title, true);
  const original = new URL("/art/manga-green.webp", page.url()).href;
  await c.edit();
  const link = c.dialog.locator('[name="cover"]');
  if (!(await link.isVisible()))
    await c.dialog.locator("details.extra-fields summary").first().click();
  await link.fill(original);
  await c.save();
  await c.verify(original);
  await c.edit();
  const first = await c.upload("#b70642");
  await c.save();
  await c.reopen(first);

  await c.edit();
  await c.picker.setInputFiles({
    name: "broken.jpg",
    mimeType: "image/jpeg",
    buffer: Buffer.from([255, 216, 255, 217]),
  });
  await c.dialog.locator(".book-cover-picker [role=alert]").waitFor();
  assert((await c.preview.getAttribute("src")) === first, "invalid input replaced a valid image");
  const second = await c.upload("#08929a");
  assert(first !== second);
  await c.save();
  await c.reopen(second);
  await c.edit();
  await c.upload("#441024");
  await c.click("取消");
  await c.dialog.waitFor({ state: "hidden" });
  await c.verify(second);
  await c.edit();
  await c.click("恢复原封面");
  await c.save();
  await c.reopen(original);
}

// The two existing, isolated profiles have just resolved a progress conflict on this novel.
export async function checkSyncedCovers(desktop: Page, mobile: Page, title: string) {
  assert.notEqual(desktop.context(), mobile.context());
  assert.equal(new URL(desktop.url()).origin, new URL(mobile.url()).origin);
  const pc = covers(desktop, title, false),
    phone = covers(mobile, title, false);
  await pc.edit();
  const first = await pc.upload("#084aca");
  await pc.save();
  await phone.reopen(first);

  // A queued edit from an older client has no way to express intentional cover removal.
  const endpoint = new URL("/api/library/sync", mobile.url()).href;
  const snapshot = async () => {
    const result = await mobile.request.get(endpoint);
    assert.equal(result.status(), 200);
    const { owner, delta } = (await result.json()) as Reply;
    assert.equal(delta.kind, "full");
    const book = delta.organizer?.books?.find((b) => b.title === title);
    assert(book && book.customCover === first);
    return { owner, book, cursor: delta.cursor };
  };
  const { owner, book, cursor } = await snapshot();
  const action = editBook(book, { ...book, chapter: book.chapter + 1 });
  delete action.coverAware;
  delete action.book!.customCover;
  const old = await mobile.request.post(endpoint, {
    headers: { [ownerHeader]: owner.uid },
    data: { action, cursor },
  });
  assert.equal(old.status(), 409);
  assert.match((await old.json()).error, /封面/);
  assert.equal((await snapshot()).book.revision, book.revision);

  await phone.edit();
  const second = await phone.upload("#e95716");
  await phone.save();
  await pc.reopen(second);
  await pc.edit();
  await pc.click("清空封面");
  await pc.save();
  await phone.reopen(null);
}
