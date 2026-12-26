import assert from "node:assert/strict";
import test from "node:test";
import {
  discoveryDetail,
  pageSize,
  seasonPage,
  seasonQuery,
  selectSeason,
  smallPageSize,
} from "../src/lib/domain/discovery.ts";
import { AppError } from "../src/lib/domain/library.ts";
import { seasonLoader } from "../src/lib/server/discovery-pages.ts";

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

test("recover a slow monthly page at the same offset and advance by unfiltered rows", async () => {
  const paths: string[] = [];
  const load = seasonLoader(async (path) => {
    paths.push(path);
    if (paths.length === 1) throw new AppError(502, "timeout");
    const query = new URLSearchParams(path.split("?")[1]);
    const offset = Number(query.get("offset"));
    const limit = Number(query.get("limit"));
    const data = Array.from({ length: limit }, (_, i) => ({
      ...raw,
      id: offset + i + 1,
      nsfw: i === 0,
      date: i === 1 ? "2025-02-03" : raw.date,
    }));
    return { offset, limit, total: 2 * pageSize + smallPageSize, data };
  });
  const query = { ...first, offset: pageSize };
  const [a, b] = await Promise.all([load(query), load(query)]);
  assert.equal(a, b);
  assert.equal(paths.length, 2);
  assert.match(paths[0], /type=2&year=2025&month=1&limit=40&offset=40&sort=date$/);
  assert.equal(paths[1], paths[0].replace("limit=40", "limit=20"));
  assert.equal(a.data.length, smallPageSize - 2);
  assert.equal(a.next?.offset, pageSize + smallPageSize);
  assert.deepEqual(seasonQuery(new URLSearchParams("year=2025&quarter=1&offset=60")), a.next);
  const rest = await load(a.next!);
  assert.equal(rest.data[0].id, pageSize + smallPageSize + 3);
  assert.deepEqual(rest.next, { ...first, month: 2 });
});

test("malformed and incomplete pages are not cached as empty results", async () => {
  for (const broken of [
    { data: [null, {}] },
    { data: [], total: 1 },
    { data: [raw], total: 100 },
    { data: [raw], total: "bad" },
    { data: [raw], total: 0 },
    { data: [], limit: -1 },
  ])
    assert.throws(() => seasonPage(broken, first), AppError);
  const limited = Array.from({ length: smallPageSize }, (_, i) => ({ ...raw, id: i + 1 }));
  assert.equal(
    seasonPage({ data: limited, limit: smallPageSize, total: 60 }, first).next?.offset,
    smallPageSize,
  );
  let ready = false;
  const load = seasonLoader(async () => (ready ? { data: [raw] } : { data: [], total: 30 }));
  await assert.rejects(load(first), { status: 502 });
  ready = true;
  assert.equal((await load(first)).data[0].id, raw.id);
});

test("only a recent, nonempty, exact page may be reused on 502; respect rate limits and expiry", async () => {
  const saved = Date.parse("2025-01-16T00:00Z");
  let now = saved,
    status = 0,
    calls = 0;
  const load = seasonLoader(
    async () => {
      calls++;
      if (status) throw new AppError(status, "unavailable");
      return { data: [raw] };
    },
    () => now,
  );
  const firstPage = await load(first);
  assert.equal(await load(first), firstPage);
  assert.equal(calls, 1);
  now += 16 * 60_000;
  status = 429;
  await assert.rejects(load(first), { status: 429 });
  assert.equal(calls, 2);
  status = 502;
  assert.deepEqual(await load(first), { ...firstPage, cachedAt: saved });
  for (const q of [
    { ...first, month: 2 },
    { ...first, year: 2024 },
    { ...first, offset: smallPageSize },
  ])
    await assert.rejects(load(q), { status: 502 });
  now += 24 * 3600_000;
  await assert.rejects(load(first), { status: 502 });
  const empty = seasonLoader(
    async () => {
      if (now > 1) throw new AppError(502, "down");
      return { data: [], total: 0 };
    },
    () => now,
  );
  now = 1;
  assert.deepEqual((await empty(first)).data, []);
  now += 16 * 60_000;
  await assert.rejects(empty(first), { status: 502 });
});
