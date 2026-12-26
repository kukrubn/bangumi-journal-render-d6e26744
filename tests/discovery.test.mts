import assert from "node:assert/strict";
import test from "node:test";
import {
  discoveryDetail,
  pageSize,
  seasonPage,
  seasonQuery,
  selectSeason,
} from "../src/lib/domain/discovery.ts";
import { AppError } from "../src/lib/domain/library.ts";

const first = { year: 2025, quarter: 1, month: 1, offset: 0 };
const raw = {
  id: 42,
  type: 2,
  name: "Test",
  name_cn: "新番",
  date: "2025-01-16",
  platform: "TV",
  rating: { score: 7.8, total: 1200 },
  collection: { wish: 20, collect: 31, doing: 48, on_hold: 1, dropped: 5 },
  meta_tags: ["科幻", "TV", "原创", " 科幻 "],
  images: { common: "javascript:alert(1)", medium: "https://example.org/1.png" },
  infobox: [
    { key: "动画制作", value: [{ v: "Studio A" }, { v: "Studio B、Studio A" }] },
    { key: "音乐制作", value: "Studio C" },
    { key: "导演", value: "导演甲" },
  ],
  summary: "  简介  ",
};

test("season boundaries reject inconsistent months and arbitrary offsets", () => {
  const query = (params: string) => seasonQuery(new URLSearchParams(params), "2025-12-20");
  assert.deepEqual(query("year=2025&quarter=1"), first);
  assert.equal(query("year=2026&quarter=4").month, 10);
  for (const invalid of [
    "",
    "year=2025&quarter=0",
    "year=2027&quarter=1",
    "year=2025&quarter=4&month=9",
    "year=2025&quarter=1&offset=12",
  ]) {
    assert.throws(() => query(invalid), AppError);
  }
});

test("advance by upstream positions and stop after the quarter even when results are filtered", () => {
  const data = Array.from({ length: pageSize }, (_, i) => ({ ...raw, id: i + 1, type: i ? 1 : 2 }));
  const page = seasonPage({ data, total: pageSize + 1 }, first);
  assert.deepEqual(page.next, { ...first, offset: pageSize });
  assert.equal(page.data.length, 1);
  assert.equal("summary" in page.data[0], false);
  assert.equal("infobox" in page.data[0], false);
  const next = seasonPage(
    {
      data: [
        { ...raw, nsfw: true },
        { ...raw, date: "2025-02-01" },
        { ...raw, date: "bad" },
      ],
    },
    page.next!,
  );
  assert.deepEqual(next, { data: [], next: { ...first, month: 2 } });
  assert.equal(seasonPage({ data: [] }, { ...first, month: 3 }).next, null);
  assert.throws(() => seasonPage({ data: [], offset: 100 }, first), AppError);
  assert.throws(() => seasonPage({ results: [] }, first), AppError);
});

test("details use animation studios, not unrelated production credits, and check subject identity", () => {
  const info = discoveryDetail(raw, 42);
  assert.equal(info.cover_url, raw.images.medium);
  assert.deepEqual(info.studios, ["Studio A", "Studio B"]);
  assert.deepEqual(info.directors, ["导演甲"]);
  assert.deepEqual(info.genres, ["TV", "科幻", "原创"]);
  assert.equal(info.summary, "简介");
  assert.equal(info.popularity, 105);
  assert.equal(discoveryDetail({ ...raw, rating: { score: 0 } }, 42).score, null);
  assert.throws(() => discoveryDetail({ ...raw, nsfw: true }, 42), AppError);
  assert.throws(() => discoveryDetail(raw, 45), AppError);
});

test("quarter ranking and combined filters are independent of the page order", () => {
  const one = discoveryDetail(raw, 42);
  const list = [
    one,
    { ...one, id: 43, score: 9, popularity: 50, studios: ["Studio C"] },
    { ...one, id: 44, score: null, popularity: 200, genres: ["奇幻"], date: "2025-01-02" },
  ];
  assert.equal(selectSeason(list, "heat", "", "")[0].id, 44);
  assert.equal(selectSeason(list, "date", "", "")[0].id, 44);
  assert.equal(selectSeason(list, "score", "", "")[0].id, 43);
  assert.deepEqual(selectSeason(list, "heat", "科幻", "Studio A"), [one]);
  assert.equal(selectSeason(list, "score", "奇幻", "Studio C").length, 0);
  assert.equal(list[0], one);
});
