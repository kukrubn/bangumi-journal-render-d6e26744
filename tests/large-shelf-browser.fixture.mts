import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Page, Route } from "playwright-core";
import { emptyOrganizer } from "../src/lib/domain/organizer.ts";
import { newBook } from "../src/lib/domain/reading.ts";
import { emptyGuest } from "../src/lib/guest/store.ts";
import { saveOrganizer } from "../src/lib/guest/shelf.ts";

// Dedicated empty guest profile. add() deliberately refuses to replace existing data.
export async function checkLargeShelf(page: Page, url: string) {
  assert.equal(new URL(url).hostname, "127.0.0.1");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(url + "/guest#manga");
  await page.locator(".reading-manga").waitFor();
  const total = 240;
  const title = (i: number) => "书架样本" + String(i).padStart(3, "0");
  const state = emptyGuest();
  const books = Array.from({ length: total }, (_, i) => {
    const stamp = new Date(Date.UTC(2025, 11, 1) - i * 60_000).toISOString();
    return {
      ...newBook("manga"),
      revision: randomUUID(),
      title: title(i),
      cover: url + "/shelf-sample/" + i + ".webp",
      totalVolumes: 4,
      createdAt: stamp,
      updatedAt: stamp,
    };
  });
  saveOrganizer(state, { version: null, organizer: { ...emptyOrganizer(), books } });
  await page.evaluate(async (data) => {
    if (location.hostname !== "127.0.0.1" || location.pathname !== "/guest")
      throw Error("Expected an empty local guest profile");
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open("bangumi-journal-guest");
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction("shelf", "readwrite");
        tx.objectStore("shelf").add(data, "local");
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onabort = () => {
          db.close();
          reject(tx.error);
        };
      };
    });
  }, state);

  const resource = await page.request.get(url + "/art/manga-green.webp");
  assert(resource.ok());
  const image = await resource.body();
  const requested = new Set<number>();
  const pattern = "**/shelf-sample/*.webp";
  const respond = async (route: Route) => {
    const i = Number(new URL(route.request().url()).pathname.split("/").pop()!.split(".")[0]);
    requested.add(i);
    if (i === 0) return route.fulfill({ status: 404, body: "missing" });
    return route.fulfill({ contentType: "image/webp", body: image });
  };
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true }).filter({ visible: true }).first();
  const cards = ".reading-grid .card-grid";
  const wooden = ".spine-room > .spine-wood";
  const full = ".case-screen[open] .spine-wood";
  const viewport = ".case-screen[open] .case-viewport";
  async function checkEnd(grid: string, scroll = "") {
    const content = page.locator(grid);
    await content.waitFor();
    const rows = content.locator(":scope > *");
    assert((await rows.count()) <= 24, "a virtualized shelf must not render the full collection");
    await page.waitForFunction(
      ({ grid, scroll, last }) => {
        const scroller = scroll ? document.querySelector(scroll) : document.scrollingElement;
        const container = document.querySelector(grid);
        if (!scroller || !container || scroller.scrollHeight <= scroller.clientHeight * 3)
          return false;
        // Measurements can refine the height while rows mount at the new position.
        scroller.scrollTop = scroller.scrollHeight;
        const row = container.lastElementChild;
        if (!row?.textContent?.includes(last)) return false;
        const bounds = row.getBoundingClientRect();
        const view = scroll ? scroller.getBoundingClientRect() : { top: 0, bottom: innerHeight };
        return bounds.bottom > view.top && bounds.top < view.bottom;
      },
      { grid, scroll, last: title(total - 1) },
    );
    const count = await rows.count();
    assert(count > 0 && count <= 24, "virtualized DOM size at end: " + count);
    assert.equal(await content.getByText(title(0), { exact: true }).count(), 0);
    if (grid !== cards) assert.equal(await content.locator(".spine-copy").count(), count * 4);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  }
  await page.route(pattern, respond);
  try {
    await page.reload();
    const first = page.locator(cards + ' .reading-card[aria-label="' + title(0) + '"]');
    await first.scrollIntoViewIfNeeded();
    await first.locator(".reading-jacket").waitFor();
    await page.waitForFunction(() =>
      Array.from(
        document.querySelectorAll<HTMLImageElement>(".reading-card .reading-cover img"),
      ).some((img) => img.naturalWidth > 0),
    );
    assert(requested.has(0) && requested.has(1));
    // The grid overscans farther than the image loader. Extra mounted cards
    // should not have a network source until they approach the viewport.
    const distant = await page.locator(cards + " .reading-cover img").evaluateAll((images) =>
      images
        .filter((img) => img.getBoundingClientRect().top > innerHeight + 490)
        .map((img) => img.getAttribute("src")),
    );
    assert(distant.every((src) => !src), "mounted covers outside the image prefetch range loaded");
    assert(
      [...requested].every((i) => i < 24),
      "distant covers fetched before scrolling",
    );
    await checkEnd(cards);
    const lastCover = page.locator(
      cards + ' .reading-card[aria-label="' + title(total - 1) + '"] .reading-cover img',
    );
    await lastCover.waitFor();
    await page.waitForFunction(
      (last) =>
        Array.from(
          document.querySelectorAll<HTMLImageElement>(".reading-card .reading-cover img"),
        ).some((img) => img.src === last && img.naturalWidth > 0),
      books.at(-1)!.cover,
    );
    assert(requested.has(total - 1) && requested.size < total / 3);
    await button("实体书柜").click();
    await page.locator(wooden).getByText(title(0), { exact: true }).first().waitFor();
    await checkEnd(wooden);
    await button("全屏展示").click();
    await page.locator(viewport).waitFor();
    await page
      .locator(full)
      .getByRole("heading", { name: title(0) })
      .waitFor();
    await checkEnd(full, viewport);
    await button("退出全屏展示").click();
    await page.locator(viewport).waitFor({ state: "hidden" });
  } finally {
    await page.unroute(pattern, respond);
  }
}
