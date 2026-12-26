import assert from "node:assert/strict";
import type { Page, Route } from "playwright-core";
import { normalizeSubject } from "../src/lib/domain/bangumi.ts";
import { discoveryDetail } from "../src/lib/domain/discovery.ts";

// An empty guest context. Only public catalogue requests are mocked, never
// the IndexedDB import or the library UI.
export async function checkDiscovery(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  const raw = [
    {
      id: 131,
      type: 2,
      name_cn: "静夜观星",
      date: "2025-01-08",
      eps: 12,
      infobox: [{ key: "动画制作", value: "观星社" }],
      meta_tags: ["科幻"],
      rating: { score: 8.2, total: 101 },
      collection: { wish: 110 },
      summary: "一场冬夜的星空之旅。",
    },
    {
      id: 132,
      type: 2,
      name_cn: "云上之春",
      date: "2025-03-21",
      eps: 10,
      infobox: [{ key: "动画制作", value: "云之社" }],
      meta_tags: ["科幻", "日常"],
      rating: { score: 9, total: 201 },
      collection: { wish: 52 },
    },
  ];
  const items = raw.map((r) => discoveryDetail(r, r.id));
  const imported: number[] = [];
  let sentIdentity = false;
  let unavailable = true;
  const mock = async (route: Route) => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    const headers = await request.allHeaders();
    if (headers["x-journal-owner"] || headers.cookie || headers.authorization) sentIdentity = true;
    if (pathname.endsWith("/discovery")) {
      if (searchParams.has("id")) {
        const json = items.find((s) => s.id === Number(searchParams.get("id")));
        return route.fulfill({ json });
      }
      const [year, quarter] = ["year", "quarter"].map((k) => Number(searchParams.get(k)));
      if (year === 2025 && quarter === 2) {
        const month = Number(searchParams.get("month") ?? 4);
        if (month === 4 && unavailable)
          return route.fulfill({ status: 502, json: { error: "目录超时" } });
        const next = month === 6 ? null : { year, quarter, month: month + 1, offset: 0 };
        const json =
          month === 5
            ? {
                data: [{ ...items[1], date: "2025-05-01" }],
                next,
                cachedAt: Date.parse("2025-05-01T00:00Z"),
              }
            : { data: [], next };
        return route.fulfill({ json });
      }
      if (year !== 2025 || quarter !== 1) return route.fulfill({ json: { data: [], next: null } });
      const json = searchParams.has("month")
        ? { data: items, next: null }
        : { data: [items[0]], next: { year, quarter, month: 3, offset: 0 } };
      return route.fulfill({ json });
    }
    const source = raw.find((r) => r.id === Number(pathname.split("/").at(-1)));
    if (!source) return route.abort();
    imported.push(source.id);
    return route.fulfill({ json: { subject: normalizeSubject(source) } });
  };

  const pattern = "**/api/guest/catalog/**";
  await page.route(pattern, mock);
  const dialog = page.getByRole("dialog");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const choose = (name: string, value: string) =>
    dialog.getByRole("combobox", { name, exact: true }).selectOption(value);
  const grid = dialog.locator(".discover-grid");
  const open = async () => {
    await button("新番探索").click();
    await choose("年份", "2025");
    await choose("季度", "1");
    await button("查看详情 云上之春").waitFor();
  };
  try {
    await open();
    assert.equal(await grid.locator("li").count(), 2, "duplicate across pages");
    assert.equal(await grid.locator("strong").first().textContent(), "静夜观星");
    assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
    await choose("排序", "score");
    assert.equal(await grid.locator("strong").first().textContent(), "云上之春");
    await choose("类型", "日常");
    await choose("制作公司", "观星社");
    await dialog.getByText("没有符合筛选条件的番剧。").waitFor();
    await choose("类型", "科幻");
    assert.equal(await grid.locator("li").count(), 1);
    await button("查看详情 静夜观星").click();
    await dialog.getByText("一场冬夜的星空之旅。").waitFor();
    assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
    await button("想看 静夜观星").click();
    await dialog.getByText("已收藏 · 想看", { exact: true }).filter({ visible: true }).waitFor();
    await button("返回新番探索").click();
    await button("清空筛选").click();
    await button("在看 云上之春").click();
    await dialog.getByText("已收藏 · 在看", { exact: true }).waitFor();
    await button("关闭").click();
    await page.reload();
    await button("分集详情 静夜观星").waitFor();
    const cards = page.locator(".entry-card");
    assert.equal(await cards.count(), 2);
    for (const [name, status] of [
      ["静夜观星", "想看"],
      ["云上之春", "在看"],
    ]) {
      assert.equal(
        await cards.filter({ hasText: name }).locator(".status-label").textContent(),
        status,
      );
    }
    await button("分集详情 静夜观星").click();
    await button("番剧资料").click();
    await dialog.getByText("一场冬夜的星空之旅。").waitFor();
    await button("关闭").click();
    await open();
    assert.equal(await grid.getByRole("button", { name: /^已收藏/ }).count(), 2);
    assert.equal(await grid.getByRole("button", { name: /^(想看|在看) / }).count(), 0);
    await choose("季度", "2");
    await dialog.getByText(/4 月目录未加载完整/).waitFor();
    await dialog.getByText(/部分结果来自.*缓存/).waitFor();
    assert.equal(await grid.locator("li").count(), 1);
    assert.equal(await grid.locator("strong").first().textContent(), "云上之春");
    unavailable = false;
    await button("重试").click();
    await button("刷新目录").waitFor();
    assert.equal(await dialog.getByText(/目录未加载完整/).count(), 0);
    assert.deepEqual(imported, [131, 132]);
    assert.equal(sentIdentity, false);
    await button("关闭").click();
  } finally {
    await page.unroute(pattern, mock);
  }
}
