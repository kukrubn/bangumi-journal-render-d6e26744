import assert from "node:assert/strict";
import test from "node:test";
import { activityDays, readingSummary, yearActivity } from "../src/lib/domain/reading-stats.ts";
import { newBook, type Book, type ReadingEvent } from "../src/lib/domain/reading.ts";

const read = (day: string, changes: Partial<ReadingEvent>): ReadingEvent => ({
  day,
  chapters: 0,
  volumes: 0,
  minutes: 0,
  words: 0,
  ...changes,
});
const watch = (entry_id: string, watched_at: string, number: number) => ({
  entry_id,
  watched_at,
  episode_number: number,
  id: entry_id + number,
});

test("书架按漫画和小说分别汇总，保留小数话，卷、章和手填时长各自统计", () => {
  const books: Book[] = [
    {
      ...newBook("manga"),
      author: "甲",
      status: "reading",
      volume: 3,
      chapter: 12.1,
      rating: 6,
      tags: [" 校园 ", "校园", ""],
    },
    {
      ...newBook("manga"),
      author: "甲",
      status: "completed",
      volume: 1,
      chapter: 7.2,
      rating: 9,
      tags: ["校园", "科幻"],
      minutes: 78,
    },
    { ...newBook("manga"), author: "乙", format: "kr_manga" },
    {
      ...newBook("novel"),
      author: "丙",
      chapter: 246,
      volume: 9,
      minutes: 511,
      words: 1302000,
      status: "dropped",
    },
  ];
  const manga = readingSummary(books, "manga");
  assert.equal(manga.count, 3);
  assert.equal(manga.chapters, 19.3);
  assert.equal(manga.volumes, 4);
  assert.equal(manga.minutes, 78);
  assert.equal(manga.words, 0);
  assert.equal(manga.average, 7.5);
  assert.equal(manga.unrated, 1);
  assert.equal(manga.ratings[8].count, 1);
  assert.equal(manga.statuses.completed, 1);
  assert.deepEqual(manga.authors[0], { name: "甲", count: 2 });
  assert.deepEqual(manga.tags, [
    { name: "校园", count: 2 },
    { name: "科幻", count: 1 },
  ]);
  assert.deepEqual(
    manga.formats.map((row) => row.count),
    [2, 1],
  );
  const novels = readingSummary(books, "novel");
  assert.equal(novels.words, 1302000);
  assert.equal(novels.average, null);
  assert.equal(novels.statuses.dropped, 1);
  assert.equal(readingSummary([], "novel").count, 0);
  assert.equal(activityDays(books, []).size, 0);
});

test("上海午夜归档并跨年重置连续天数，单部作品同日多笔记录只占一档热度", () => {
  const manga = {
    ...newBook("manga"),
    id: "same",
    chapter: 56,
    events: [
      read("2026-01-01", { chapters: 0.5, minutes: 10 }),
      read("2026-01-01", { chapters: 1, volumes: 2 }),
      read("2026-01-02", {}),
    ],
  };
  const events = [
    watch("same", "2025-12-31T15:59:59Z", 1),
    watch("same", "2025-12-31T16:00:00Z", 2),
    watch("same", "2025-12-31T16:00:01Z", 3),
  ];
  const days = activityDays([manga], events);
  const year = yearActivity(days, "2026");
  assert.equal(days.size, 2);
  assert.equal(year.active, 1);
  assert.equal(year.longest, 1);
  assert.equal(year.total.episodes, 2);
  assert.deepEqual(year.total.manga, { chapters: 1.5, minutes: 10, volumes: 2, words: 0 });
  assert.equal(year.months[0].heat[0], 2);
  assert.equal(year.months[0].records.length, 1);
  assert.equal(year.months[11].heat[30], 0);
  assert.equal(yearActivity(days, "2025").total.episodes, 1);
});

test("闰年的阅读热力图连续跨月，只有字数或时长的活动也会计入", () => {
  const book = {
    ...newBook("novel"),
    events: [
      read("2024-02-28", { chapters: 5 }),
      read("2024-02-29", { words: 2400 }),
      read("2024-03-01", { minutes: 28 }),
      read("2024-03-05", { volumes: 1 }),
    ],
  };
  const report = yearActivity(activityDays([book], []), "2024");
  assert.equal(report.active, 4);
  assert.equal(report.longest, 3);
  assert.equal(report.months[1].leading, 3);
  assert.equal(report.months[1].heat.length, 29);
  assert.equal(report.months[1].records[1].day, "2024-02-29");
  assert.equal(report.months[2].heat[0], 1);
  assert.equal(report.months[2].heat[1], 0);
  assert.deepEqual(report.total.novel, { chapters: 5, volumes: 1, words: 2400, minutes: 28 });
});
