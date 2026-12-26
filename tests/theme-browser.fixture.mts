import assert from "node:assert/strict";
import type { Page } from "playwright-core";

const themes = [
  ["green", "森林绿", "/art/login-station.webp"],
  ["red", "樱桃红", "/art/cherry-street.webp"],
  ["blue", "天空蓝", "/art/coastal-train.webp"],
  ["purple", "薰衣草紫", "/art/starlit-lake.webp"],
  ["yellow", "琥珀黄", "/art/ginkgo-avenue.webp"],
] as const;

// Use an isolated guest context with service workers enabled.
export async function checkThemes(page: Page) {
  const url = new URL(page.url());
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/guest");
  const dialog = page.getByRole("dialog");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const choose = async (name: string) => {
    await dialog.getByRole("button", { name, exact: true }).click();
    await dialog.getByRole("button", { name, exact: true, pressed: true }).waitFor();
  };
  const applied = (p: Page, palette: string, mode: string) =>
    p.locator(`html[data-palette="${palette}"][data-theme="${mode}"] .hero`).waitFor();
  const fits = async () => {
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  };
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await applied(page, "green", "light");
  await button("主题配色").click();
  const combinations = new Set<string>();
  for (const [name, mode] of [
    ["浅色", "light"],
    ["深色", "dark"],
  ]) {
    await choose(name);
    for (const [palette, label, art] of themes) {
      await choose(label);
      await applied(page, palette, mode);
      const skin = await page.locator(".hero").evaluate((hero) => {
        const css = getComputedStyle(hero);
        const token = (name: string) => css.getPropertyValue("--" + name).trim();
        // Let the browser resolve color keywords, shorthand hex and CSS variables.
        const probe = document.createElement("span");
        hero.appendChild(probe);
        const luminance = (name: string) => {
          probe.style.color = token(name);
          const [r, g, b] = getComputedStyle(probe)
            .color.match(/\d+/g)!
            .map((part) => {
              const c = Number(part) / 255;
              return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
            });
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const contrast = (a: string, b: string) => {
          const x = luminance(a),
            y = luminance(b);
          return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
        };
        const minContrast = Math.min(
          contrast("on-solid", "solid"),
          contrast("ink", "bg"),
          contrast("brand", "tint"),
          contrast("accent", "tint"),
          contrast("muted", "surface"),
        );
        probe.remove();
        return {
          brand: token("brand"),
          bg: token("bg"),
          minContrast,
          chrome: token("chrome"),
          meta: document.querySelector('meta[name="theme-color"]')?.getAttribute("content"),
          image: getComputedStyle(hero, "::before").backgroundImage,
        };
      });
      assert(skin.minContrast >= 4.5, label + " " + name + " text contrast " + skin.minContrast);
      assert.equal(skin.meta, skin.chrome);
      assert(skin.brand && skin.bg && skin.image.includes(art), label + " " + name);
      combinations.add(skin.brand + "/" + skin.bg);
      await fits();
    }
  }
  assert.equal(combinations.size, 10);
  await button("关闭").click();
  assert.deepEqual(
    await page.evaluate(() => [
      localStorage.getItem("journal-palette"),
      localStorage.getItem("journal-theme"),
    ]),
    ["yellow", "dark"],
  );
  await page.reload();
  await applied(page, "yellow", "dark");

  // A second tab shares this browser's preferences without a server round trip.
  const popup = page.waitForEvent("popup");
  await page.evaluate(() => {
    window.open("/guest", "_blank");
  });
  const desktop = await popup;
  try {
    await desktop.setViewportSize({ width: 1280, height: 844 });
    await applied(desktop, "yellow", "dark");
    await button("切换浅色模式").click();
    await applied(page, "yellow", "light");
    await applied(desktop, "yellow", "light");
    await button("主题配色").click();
    await choose("天空蓝");
    await applied(desktop, "blue", "light");
    await choose("跟随系统");
    await page.emulateMedia({ colorScheme: "dark" });
    await applied(page, "blue", "dark");
    await page.emulateMedia({ colorScheme: "light" });
    await applied(page, "blue", "light");
    await button("关闭").click();
  } finally {
    await desktop.close();
  }

  const paths = themes
    .map(([, , path]) => path as string)
    .concat([
      "/art/room.webp",
      "/art/manga-green.webp",
      "/art/novel-green.webp",
      "/art/manga-red.webp",
      "/art/novel-red.webp",
      "/art/manga-blue.webp",
      "/art/novel-blue.webp",
      "/art/manga-purple.webp",
      "/art/novel-purple.webp",
      "/art/manga-yellow.webp",
      "/art/novel-yellow.webp",
    ]);
  const deadline = Date.now() + 20000;
  for (;;) {
    const ready = await page.evaluate(async (urls) => {
      if (!navigator.serviceWorker.controller) return false;
      const images = await Promise.all(
        urls.map(async (url) => {
          const response = await caches.match(url);
          return response?.ok && (await response.arrayBuffer()).byteLength > 0;
        }),
      );
      return images.every(Boolean);
    }, paths);
    if (ready) break;
    assert(Date.now() < deadline, "Offline art cache did not finish");
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  await page.setViewportSize({ width: 320, height: 740 });
  await page.context().setOffline(true);
  try {
    const response = await page.reload();
    assert(response?.fromServiceWorker());
    await applied(page, "blue", "light");
    await button("主题配色").click();
    for (const [palette, label, art] of themes) {
      await choose(label);
      await applied(page, palette, "light");
      await fits();
      await page.evaluate(async (path) => {
        const image = new Image();
        image.src = path;
        await image.decode();
      }, art);
    }
    await button("关闭").click();
  } finally {
    await page.context().setOffline(false);
  }
}
