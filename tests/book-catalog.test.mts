import assert from "node:assert/strict";
import test from "node:test";
import {
  bangumiBook,
  bookQuery,
  lookupTerm,
  neoBook,
  readingLink,
} from "../src/lib/domain/book-catalog.ts";

test("书籍查询只提取可靠目录 ID，保留纯数字、含冒号等书名，限制翻页", () => {
  assert.deepEqual(lookupTerm("chii.in/subject/120?ref=private#details", "neodb"), {
    provider: "bangumi",
    byId: true,
    q: "120",
  });
  assert.equal(lookupTerm("00120", "bangumi").q, "120");
  assert.equal(lookupTerm("86", "bangumi", true).byId, false);
  assert.equal(lookupTerm("Re:从零开始", "bangumi").byId, false);
  assert.equal(
    lookupTerm("https://neodb.social/book/78UTGl3jfIjcHowHKtNXjT?from=test", "bangumi").q,
    "78UTGl3jfIjcHowHKtNXjT",
  );
  for (const url of [
    "https://evil.com/subject/7",
    "https://bgm.tv@evil.com/subject/7",
    "http://user@bgm.tv/subject/5",
    "https://bgm.tv:8888/subject/4",
    "javascript:wrong",
    "https://neodb.social/movie/78UTGl3jfIjcHowHKtNXjT",
    "https://neodb.social/book/no",
    "0",
  ]) {
    assert.throws(() => lookupTerm(url, "bangumi"));
  }
  const good = { kind: "manga", q: "一部作品", provider: "bangumi" };
  for (const patch of [
    { kind: "anime" },
    { provider: "another" },
    { page: "foobar" },
    { page: "21" },
    { q: "" },
    { q: "1", page: "2" },
    { q: "a".repeat(121) },
  ]) {
    const params = new URLSearchParams(good);
    for (const [key, value] of Object.entries(patch)) params.set(key, value);
    assert.throws(() => bookQuery(params));
  }
});

test("网文与漫画链接在本机形成作品书签，移除章节、追踪参数和私密令牌", () => {
  assert.deepEqual(readingLink(" N1234Ab ", "novel"), {
    title: "",
    format: "jp_web",
    url: "https://ncode.syosetu.com/n1234ab/",
  });
  assert.equal(
    readingLink("https://ncode.syosetu.com/n1234ab/56/?k=private#bookmark", "novel")?.url,
    "https://ncode.syosetu.com/n1234ab/",
  );
  assert.equal(
    readingLink("kakuyomu.jp/works/112345/episodes/65432", "novel")?.url,
    "https://kakuyomu.jp/works/112345",
  );
  assert.equal(
    readingLink("https://m.qidian.com/book/123/?src=a", "novel")?.url,
    "https://www.qidian.com/book/123/",
  );
  assert.equal(
    readingLink("www.jjwxc.net/onebook.php?novelid=567&chapterid=123", "novel")?.url,
    "https://www.jjwxc.net/onebook.php?novelid=567",
  );
  assert.equal(
    readingLink("manga.bilibili.com/detail/mc123", "manga")?.url,
    "https://manga.bilibili.com/detail/mc123",
  );
  assert.equal(
    readingLink("https://comic.naver.com/webtoon/list?titleId=123&page=1", "manga")?.format,
    "kr_manga",
  );
  for (const link of [
    "https://m.qidian.com.example/book/12/",
    "https://name:password@www.qidian.com/book/123",
    "https://www.jjwxc.net/onebook.php?novelid=1foo",
    "javascript:test",
  ])
    assert.equal(readingLink(link, "novel"), null);
  assert.equal(readingLink("N4321A", "manga"), null);
});

test("漫画区分系列与单行本、原作与画师，连载话数不触发完结", () => {
  const item = {
    id: 2,
    type: 1,
    platform: "漫画",
    series: true,
    name_cn: "测试",
    name: "原文",
    infobox: [
      { key: "作画", value: "画师" },
      { key: "原作", value: [{ v: "甲" }, { v: "乙" }] },
    ],
    meta_tags: ["韩国", "连载中", "小说改"],
    tags: [{ name: "韩国" }, { name: "奇幻" }],
    images: { common: "javascript:bad", large: "https://lain.bgm.tv/pic/cover/l/20/20/234.jpg" },
    eps: 36,
    total_episodes: 999,
    volumes: 5,
  };
  const hit = bangumiBook(item, "manga");
  assert.equal(hit?.label, "漫画系列");
  assert.equal(hit?.seed.format, "kr_manga");
  assert.equal(hit?.seed.author, "甲、乙");
  assert.equal(hit?.seed.artist, "画师");
  assert.equal(hit?.seed.latestChapter, 36);
  assert.equal(hit?.seed.totalChapters, null);
  assert.equal(hit?.seed.totalVolumes, 5);
  assert.equal(hit?.seed.cover, item.images.large);
  const resized = "https://lain.bgm.tv/r/400/pic/cover/l/20/20/234.jpg";
  assert.equal(bangumiBook({ ...item, images: { common: resized } }, "manga")?.seed.cover, resized);
  for (const url of [
    resized.replace("/400/", "/user/"),
    resized.replace("lain.bgm.tv", "example.org"),
  ])
    assert.equal(bangumiBook({ ...item, images: { common: url } }, "manga")?.seed.cover, null);
  assert.equal(hit?.seed.tags?.filter((t) => t === "韩国").length, 1);
  assert.equal(bangumiBook(item, "novel"), null);
  const single = bangumiBook(
    { ...item, series: false, meta_tags: ["单行本", "已完结", "中国"] },
    "manga",
  );
  assert.equal(single?.label, "漫画单行本");
  assert.equal(single?.seed.format, "cn_manga");
  assert.equal(single?.seed.totalChapters, 36);
  assert.equal(single?.seed.publication, "finished");
  for (const patch of [{ type: 2 }, { id: 0 }, { platform: "画集" }, { nsfw: true }]) {
    assert.equal(bangumiBook({ ...item, ...patch }, "manga"), null);
  }
});

test("小说忽略不明章节数量，过滤不受信的封面地址", () => {
  const raw = {
    id: 4,
    type: 1,
    platform: "小说",
    name: "  原名   ",
    meta_tags: ["日本", "轻小说"],
    eps: 0,
    total_episodes: 54,
    volumes: -1,
    images: { common: "http://localhost/pic/cover/foo.png" },
  };
  const b = bangumiBook(raw, "novel")?.seed;
  assert.equal(b?.format, "light_novel");
  assert.equal(b?.title, "原名");
  assert.equal(b?.cover, null);
  assert.equal(b?.totalChapters, null);
  assert.equal(b?.totalVolumes, null);
  assert.equal(bangumiBook(raw, "manga"), null);
});

test("NeoDB 仅解析图书，保留来源页供用户回访", () => {
  const raw = {
    uuid: "78UTGl3jfIjcHowHKtNXjT",
    category: "book",
    title: "长篇",
    author: ["甲", "乙"],
    tags: ["中国", "网络文学"],
    cover_image_url: "https://neodb.social/m/book/image.jpg",
    url: "https://example.org/",
  };
  const hit = neoBook(raw, "novel");
  assert.equal(hit?.url, "https://neodb.social/book/" + raw.uuid);
  assert.equal(hit?.seed.url, hit?.url);
  assert.equal(hit?.seed.cover, raw.cover_image_url);
  assert.equal(hit?.seed.format, "cn_web");
  assert.equal(hit?.seed.author, "甲、乙");
  assert.equal(neoBook({ ...raw, category: "movie" }, "novel"), null);
  assert.equal(neoBook({ ...raw, uuid: "invalid" }, "novel"), null);
});
