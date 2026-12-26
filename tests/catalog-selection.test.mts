import assert from "node:assert/strict";
import test from "node:test";
import {
  catalogTerms,
  groupHits,
  sourceOf,
  catalogChanges,
} from "../src/lib/domain/catalog-selection.ts";
import {
  catalogCacheName,
  catalogMaxAge,
  clearCatalog,
  pageCache,
} from "../src/lib/domain/catalog-cache.ts";
import { publicBookPage, neoBook, type BookHit } from "../src/lib/domain/book-catalog.ts";
import { parseBook, newBook, editBook } from "../src/lib/domain/reading.ts";
import { cleanAction } from "../src/lib/domain/shelf-sync.ts";

const id = "31VMWPxMud2vQfpVcDZq72";
const neo = neoBook({ uuid: id, title: "时雨书店", author: ["夏川"], category: "book" }, "novel")!;
const bangumi: BookHit = {
  label: "小说系列",
  url: "https://bgm.tv/subject/123",
  seed: {
    title: "时雨 书店",
    author: "[日] 夏川",
    bangumiId: 123,
  },
};

test("联合按书名查两处，链接和编号只查所属目录，不透传 URL 参数", () => {
  assert.deepEqual(
    catalogTerms("时雨", "both").map((t) => t.provider),
    ["bangumi", "neodb"],
  );
  assert.deepEqual(catalogTerms("123", "both"), [{ provider: "bangumi", byId: true, q: "123" }]);
  assert.deepEqual(
    catalogTerms("9780000000001", "both", true).map((t) => t.provider),
    ["bangumi", "neodb"],
  );
  assert.equal(catalogTerms("9780000000001", "both")[0].provider, "neodb");
  assert.deepEqual(catalogTerms(neo.url + "?token=private#position", "both"), [
    { provider: "neodb", q: id, byId: true },
  ]);
  assert.deepEqual(catalogTerms(bangumi.url + "?key=password", "neodb"), [
    { provider: "bangumi", q: "123", byId: true },
  ]);
  for (const input of [
    "https://example.org/share?secret=1",
    "https://bgm.tv.example.org/subject/3",
    "javascript:bad",
  ])
    assert.throws(() => catalogTerms(input, "both"));
});

test("合并保留可选来源，防止同名不同作者、同源分卷和多版本误合并", () => {
  assert.deepEqual(groupHits([bangumi, bangumi], [neo, neo]), [[bangumi, neo]]);
  const variant = { ...neo, url: neo.url.slice(0, -1) + "A" };
  assert.equal(groupHits([bangumi], [neo, variant]).length, 3);
  assert.equal(groupHits([bangumi], [{ ...neo, seed: { ...neo.seed, author: "山川" } }]).length, 2);
  assert.equal(
    groupHits([bangumi], [{ ...neo, seed: { ...neo.seed, title: "时雨书店（上）" } }]).length,
    2,
  );
  assert.equal(groupHits([bangumi], [{ ...neo, seed: { ...neo.seed, author: null } }]).length, 2);
});

function localStore() {
  const values = new Map<string, string>();
  return {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => {
      values.set(k, v);
    },
    removeItem: (k: string) => {
      values.delete(k);
    },
  };
}
const scope = {
  kind: "novel" as const,
  ownerId: "test-user",
  term: catalogTerms("confidential-term", "neodb")[0],
  page: 1,
};

test("缓存按账号与类别隔离，持久化只含公开资料，失效、清除、损坏和配额不足均可处理", async () => {
  const s = localStore();
  const cache = (await pageCache(scope, s))!;
  assert(cache);
  const other = (await pageCache({ ...scope, ownerId: "other-user" }, s))!;
  const dirty = {
    ...neo,
    seed: {
      ...neo.seed,
      url: "https://reader.example.org/?key=private",
      cover: "https://neodb.social/m/book/a.jpg?token=private#private",
      notes: ["private"],
      customCover: "private",
      review: "private",
    },
  };
  const page = { items: [dirty], more: false };
  cache.put(page);
  assert.equal(cache.get()?.page.items[0].seed.url, neo.url);
  assert.equal(cache.get()?.page.items[0].seed.cover, "https://neodb.social/m/book/a.jpg");
  assert.equal(other.get(), undefined);
  assert.equal((await pageCache({ ...scope, kind: "manga" }, s))?.get(), undefined);
  assert.doesNotMatch(s.getItem(catalogCacheName)!, /private|confidential-term|test-user/);
  assert.throws(() =>
    publicBookPage({ ...page, items: [{ ...neo, url: "javascript:bad" }] }, "neodb", "novel"),
  );
  other.put(page);
  await clearCatalog(scope.ownerId, s);
  assert(!cache.get() && other.get());
  const rows = JSON.parse(s.getItem(catalogCacheName)!);
  rows[0].saved = Date.now() - catalogMaxAge;
  s.setItem(catalogCacheName, JSON.stringify(rows));
  assert.equal(other.get(), undefined);
  s.setItem(catalogCacheName, "broken json");
  assert.equal(cache.get(), undefined);
  cache.put(page);
  assert(cache.get());
  cache.put(null);
  assert.equal(cache.get(), undefined);
  for (let i = 0; i < 39; i++)
    (await pageCache({ ...scope, term: { ...scope.term, q: "title " + i } }, s))!.put(page);
  assert.equal(JSON.parse(s.getItem(catalogCacheName)!).length, 32);
  s.setItem = () => {
    throw new Error("quota");
  };
  assert.doesNotThrow(() => cache.put(page));
});

test("旧链接仍识别 NeoDB，替换阅读网址后 ID 经动作与恢复校验保持，刷新不触碰个人字段", () => {
  const draft = {
    ...newBook("novel"),
    ...neo.seed,
    chapter: 7,
    latestChapter: 8,
    volume: 2,
    tags: ["私人标签"],
    review: "自己的记录",
    url: "https://example.org/read",
  };
  const book = editBook(undefined, draft).book!;
  assert.equal(book.neodbId, id);
  const legacy = { ...draft, url: neo.url, neodbId: undefined };
  assert.equal(sourceOf(legacy)?.q, id);
  assert.equal(sourceOf(book)?.q, id);
  assert(!Object.hasOwn(parseBook(legacy), "neodbId"));
  assert.throws(() => parseBook({ ...draft, neodbId: id + "?secret" }));
  const changes = catalogChanges(
    {
      ...neo.seed,
      title: "新标题",
      author: "新作者",
      totalChapters: 3,
      totalVolumes: 1,
      latestChapter: 5,
      tags: ["目录标签"],
    },
    (key) => String(book[key] ?? ""),
  );
  assert.deepEqual(
    changes.filter((c) => !c.blocked).map((c) => c.field),
    ["title", "author"],
  );
  assert.deepEqual(
    changes.filter((c) => c.blocked).map((c) => c.field),
    ["totalVolumes", "totalChapters", "latestChapter"],
  );
  const update = cleanAction(editBook(book, { ...book, author: "新作者" }));
  assert(update.kind === "reading" && update.studioAware);
  assert.equal(update.book?.neodbId, id);
  assert.equal(update.book?.url, draft.url);
  assert.deepEqual(update.book?.tags, draft.tags);
  assert.equal(update.book?.review, draft.review);
});
