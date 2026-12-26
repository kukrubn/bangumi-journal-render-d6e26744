import test from "node:test";
import assert from "node:assert/strict";
import {
  addRelated,
  isSequel,
  moveMember,
  parseSeries,
  relatedAnime,
  seriesProgress,
} from "../src/lib/domain/series.ts";
import { AppError, type Entry } from "../src/lib/domain/library.ts";

const id = (i: number) => "b77aaa65-c9cf-4526-a8c3-" + String(i).padStart(12, "0");
const group = { id: id(0), name: "星海", entryIds: [id(1), id(2)] };
const relation = (id: number, relation: string) => ({
  id,
  type: 2,
  name: "アニメ",
  name_cn: "动画",
  relation,
});
const [sequel, prequel] = relatedAnime([relation(1, "前传"), relation(2, "续集")], 3);

test("系列允许空组与跨组引用，按原顺序保留成员并严格校验 UUID 和字段", () => {
  assert.deepEqual(parseSeries([{ ...group, name: " 星海 " }]), [group]);
  assert.equal(parseSeries([group, { ...group, id: id(4) }]).length, 2);
  assert.deepEqual(parseSeries([{ ...group, entryIds: [] }])[0].entryIds, []);
  for (const bad of [
    undefined,
    {},
    [null],
    [{ ...group, id: "0" }],
    [group, { ...group, id: group.id.toUpperCase() }],
    [{ ...group, name: " " }],
    [{ ...group, name: "A\0B" }],
    [{ ...group, name: "x".repeat(101) }],
    [{ ...group, owner_id: id(4) }],
    [{ ...group, entryIds: null }],
    [{ ...group, entryIds: [0] }],
    [{ ...group, entryIds: [id(5), id(5).toUpperCase()] }],
    [{ ...group, entryIds: Array.from({ length: 1001 }, (_, i) => id(i)) }],
    Array.from({ length: 501 }, (_, i) => ({ ...group, id: id(i) })),
    Array.from({ length: 11 }, (_, i) => ({
      ...group,
      id: id(i),
      entryIds: Array.from({ length: 1000 }, (_, n) => id(n)),
    })),
  ])
    assert.throws(() => parseSeries(bad), AppError);
});

test("Bangumi 关联作品仅保留可导入的动画，排除自身、重复项和异常封面，优先续作", () => {
  const links = relatedAnime(
    [
      null,
      {},
      { ...relation(100, "书籍"), type: 1 },
      relation(1, "主线"),
      { ...relation(2, "未知"), nsfw: true },
      { ...relation(3, "外传"), images: { common: "javascript:x" } },
      relation(4, "前传"),
      relation(5, "其他"),
      relation(5, "续集"),
      relation(5, "同一世界观"),
      { ...relation(6, "续作"), name_cn: "  ", images: { medium: "https://lain.bgm.tv/a.jpg" } },
    ],
    1,
  );
  assert.deepEqual(
    links.map((link) => link.id),
    [5, 6, 4, 3],
  );
  assert.equal(links[0].relation, "续集");
  assert.ok(isSequel(links[1]));
  assert.equal(links[1].title_cn, null);
  assert.equal(links[1].cover_url, "https://lain.bgm.tv/a.jpg");
  assert.equal(links[3].cover_url, null);
  assert.throws(() => relatedAnime({ data: [] }, 1), AppError);
});

test("相邻插入前传或续集，已有自定顺序优先，重复点击不会追加成员", () => {
  const after = addRelated(group, id(1), id(3), sequel);
  assert.deepEqual(after.entryIds, [id(1), id(3), id(2)]);
  assert.deepEqual(addRelated(after, id(1), id(3), sequel), after);
  assert.deepEqual(addRelated(after, id(1), id(3), prequel), after);
  assert.deepEqual(addRelated(group, id(1), id(3), prequel).entryIds, [id(3), id(1), id(2)]);
  assert.deepEqual(addRelated(group, id(4), id(1), sequel).entryIds, [id(4), id(1), id(2)]);
  assert.deepEqual(addRelated(group, id(4), id(3), prequel).entryIds, [id(1), id(2), id(3), id(4)]);
  assert.deepEqual(group.entryIds, [id(1), id(2)]);
});

test("调整顺序保持不可变，不会越界或误操作已移除条目", () => {
  assert.deepEqual(moveMember(group, id(1), 1).entryIds, [id(2), id(1)]);
  assert.deepEqual(moveMember(group, id(2), -1).entryIds, [id(2), id(1)]);
  assert.equal(moveMember(group, id(1), -1), group);
  assert.equal(moveMember(group, id(2), 1), group);
  assert.equal(moveMember(group, id(4), 1), group);
  assert.deepEqual(group.entryIds, [id(1), id(2)]);
});

test("总进度按集数加权，未知总集数不伪造精度，下一部跳过看完、搁置与抛弃", () => {
  const entry = (
    watch_status: Entry["watch_status"],
    watched_episodes: number,
    total_episodes: number | null,
  ) => ({ watch_status, watched_episodes, total_episodes });
  const film = entry("completed", 1, 1),
    next = entry("planned", 0, 9);
  assert.deepEqual(seriesProgress([film, next]), {
    watched: 1,
    total: 10,
    fraction: 0.1,
    completed: 1,
    next,
  });
  const ongoing = entry("watching", 4, null);
  const stats = seriesProgress([
    film,
    entry("watching", 8, 8),
    entry("on_hold", 4, 9),
    entry("dropped", 2, 3),
    ongoing,
    next,
  ]);
  assert.equal(stats.fraction, 2 / 6);
  assert.equal(stats.total, null);
  assert.equal(stats.watched, 19);
  assert.equal(stats.next, ongoing);
  assert.equal(seriesProgress([]).fraction, 0);
  assert.equal(seriesProgress([film]).next, undefined);
});
