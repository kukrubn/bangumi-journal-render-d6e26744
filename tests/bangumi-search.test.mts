import assert from "node:assert/strict";
import test from "node:test";
import { preview } from "../src/lib/domain/bangumi.ts";
import { resilientSearch } from "../src/lib/domain/bangumi-search.ts";
import { AppError } from "../src/lib/domain/library.ts";

const unavailable = new AppError(502, "暂时无法连接 Bangumi");
const card = {
  id: 400602,
  type: 2,
  name_cn: "葬送的芙莉莲",
  air_date: "2023-09-29",
  summary: "不要展示正文",
  images: { common: "http://lain.bgm.tv/pic/cover/c/13/c5/400602_ZI8Y9.jpg" },
};

test("优先按类型搜索，保留分页，空结果不会触发兼容接口", async () => {
  for (const type of [1, 2] as const) {
    const page = await resilientSearch(
      async (path, ttl, body) => {
        assert.equal(path, "/v0/search/subjects?limit=2&offset=4");
        assert.equal(ttl, 300000);
        assert.deepEqual(body, {
          keyword: "标题",
          sort: "match",
          filter: type === 1 ? { type: [1], nsfw: false } : { type: [2] },
        });
        return { data: type === 1 ? [] : [card, card], total: 7 };
      },
      type,
      "标题",
      4,
      2,
    );
    assert.equal(page.fallback, false);
    assert.equal(page.nextOffset, type === 1 ? null : 6);
  }
});

test("明确拒绝、限流、Retry-After 和非上游错误均不绕过", async () => {
  for (const error of [
    new AppError(403, ""),
    new AppError(404, ""),
    new AppError(429, ""),
    new AppError(502, "", 4),
    new AppError(503, ""),
    new Error("unexpected"),
  ]) {
    let calls = 0;
    await assert.rejects(
      resilientSearch(
        async () => {
          calls++;
          throw error;
        },
        2,
        "标题",
        0,
        12,
      ),
      (e) => e === error,
    );
    assert.equal(calls, 1);
  }
});

test("异常关键词不拼接为路径，无数据时停止分页，详情限流立即停止", async () => {
  for (const keyword of [".", "..", "\ud800"]) {
    await assert.rejects(
      resilientSearch(
        async (_, __, body) => {
          assert(body);
          throw unavailable;
        },
        2,
        keyword,
        0,
        12,
      ),
      (e) => e === unavailable,
    );
  }
  const empty = await resilientSearch(
    async (_, __, body) => {
      if (body) throw unavailable;
      return { results: 0 };
    },
    2,
    "作品",
    0,
    12,
  );
  assert.deepEqual(empty, { data: [], fallback: true, nextOffset: null });
  const busy = new AppError(429, "稍后重试", 5);
  let requests = 0;
  await assert.rejects(
    resilientSearch(
      async (path, _, body) => {
        if (body) throw unavailable;
        if (path.startsWith("/search/subject/"))
          return { list: [1, 2, 3].map((id) => ({ id, type: 1 })) };
        requests++;
        throw busy;
      },
      1,
      "作品",
      0,
      20,
    ),
    (e) => e === busy,
  );
  assert.equal(requests, 1);
});

test("动画兼容搜索只接收动画与官方封面，旧版每页最多十部", async () => {
  for (const limit of [3, 12]) {
    const size = Math.min(10, limit);
    const page = await resilientSearch(
      async (path, _, body) => {
        if (body) throw unavailable;
        assert.equal(
          path,
          "/search/subject/a%2Fb%3Fx%3Dy%23z?type=2&responseGroup=small&start=10&max_results=" +
            size,
        );
        return {
          results: 40,
          list: [
            card,
            { ...card, id: 2, type: 1 },
            { ...card, id: 3, images: { common: "https://lain.bgm.tv.example/pic/cover/l/3.jpg" } },
          ],
        };
      },
      2,
      "a/b?x=y#z",
      10,
      limit,
    );
    assert.equal(page.fallback, true);
    assert.equal(page.nextOffset, 10 + size);
    assert.equal(page.data.length, 2);
    assert(!Object.hasOwn(page.data[0] as object, "summary"));
    assert.equal(preview(page.data[0])?.cover_url, card.images.common.replace("http:", "https:"));
    assert.equal(preview(page.data[0])?.date, card.air_date);
    assert.equal(preview(page.data[1])?.cover_url, null);
  }
});

test("旧图书结果限量核实详情，拒绝未知分类、错 ID、成人和任意 URL", async () => {
  const ids: number[] = [];
  const book = { id: 1, type: 1, name_cn: "示例", platform: "小说", nsfw: false };
  const page = await resilientSearch(
    async (path, _, body) => {
      if (body) throw unavailable;
      if (path.startsWith("/search/subject/"))
        return {
          results: 1000,
          list: [0, 1, 1, 2, 3, 4].map((id) => ({ id, type: 1, url: "https://example.org/" })),
        };
      assert.match(path, /^\/v0\/subjects\/[1-3]$/);
      const id = Number(path.split("/").pop());
      ids.push(id);
      return id === 2 ? { ...book, id, platform: null } : id === 3 ? { ...book, id: 4 } : book;
    },
    1,
    "示例",
    0,
    20,
  );
  assert.deepEqual(ids, [1, 2, 3]);
  assert.deepEqual(page, { data: [book], fallback: true, nextOffset: null });
  const restricted = await resilientSearch(
    async (path, _, body) => {
      if (body) throw unavailable;
      if (path.startsWith("/search/subject/")) return { list: [book] };
      return { ...book, nsfw: true };
    },
    1,
    "示例",
    0,
    20,
  );
  assert.deepEqual(restricted.data, []);
});

test("备用搜索单项失败保留已核实的书，全部超时不伪装成零结果", async () => {
  const read = (all: boolean) => async (path: string) => {
    if (path.startsWith("/search/subject/"))
      return {
        list: [
          { type: 1, id: 42 },
          { type: 1, id: 43 },
        ],
      };
    if (!all && path.endsWith("/42")) return { type: 1, id: 42, name_cn: "样书", platform: "小说" };
    throw unavailable;
  };
  const part = await resilientSearch(read(false), 1, "样书", 0, 20);
  assert.equal(part.data.length, 1);
  await assert.rejects(resilientSearch(read(true), 1, "样书", 0, 20), (e) => e === unavailable);
});
