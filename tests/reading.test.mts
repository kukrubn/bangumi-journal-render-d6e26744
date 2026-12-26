import test from "node:test";
import assert from "node:assert/strict";
import { unzipSync, strFromU8 } from "fflate";
import { editBook, applyBook, newBook, parseBook } from "../src/lib/domain/reading.ts";
import {
  updateReading,
  emptyOrganizer,
  mapOrganizer,
  parseOrganizer,
} from "../src/lib/domain/organizer.ts";
import { cleanAction, projectShelf, type Shelf } from "../src/lib/domain/shelf-sync.ts";
import { emptyTables, planRestore } from "../src/lib/domain/backup.ts";
import { fullCsvZip } from "../src/lib/domain/backup-csv.ts";

const day = new Date("2026-06-01T17:30:00Z");
const create = () =>
  editBook(
    undefined,
    { ...newBook("manga"), title: "魔法书店", chapter: 12.5, bangumiId: 138 },
    true,
    day,
  );
test("漫画半话、上海日期、计时合并、初始进度和校正分开", () => {
  const first = create().book!;
  assert.equal(first.events.length, 0);
  const plus = editBook(first, { ...first, chapter: 13.5 }, true, day).book!;
  assert.equal(plus.status, "reading");
  const again = editBook(plus, { ...plus, volume: 1, minutes: 8, chapter: 14 }, true, day).book!;
  assert.deepEqual(again.events, [
    { day: "2026-06-02", volumes: 1, chapters: 1.5, minutes: 8, words: 0 },
  ]);
  assert.equal(plus.events[0].chapters, 1);
  assert.deepEqual(editBook(again, { ...again, chapter: 50 }, false).book?.events, again.events);
  assert.throws(() => parseBook({ ...first, kind: "novel", format: "jp_web" }));
  for (const value of [
    { totalChapters: 10 },
    { chapter: -5 },
    { url: "javascript:alert(1)" },
    { cover: "data:text/html,x" },
    { rating: 11 },
    { tags: [""] },
    { minutes: -1 },
  ])
    assert.throws(() => parseBook({ ...first, ...value }));
});
test("书架变更可重复提交、跨作品合并、同一本书拒绝旧版本和旧删除", () => {
  const add = create(),
    b = add.book!;
  const saved = updateReading(null, add);
  assert.equal(updateReading(saved, add), saved);
  assert.throws(() => updateReading(saved, create()));
  const advance = editBook(b, { ...b, chapter: 13.5 });
  const second = editBook(undefined, { ...newBook("novel"), title: "星川" });
  const both = updateReading(updateReading(saved, second), advance);
  assert.equal(both.books?.length, 2);
  assert.throws(() => updateReading(both, editBook(b, null)));
  assert.throws(() => updateReading(both, editBook(b, { ...b, chapter: 14.5 })));
  assert.throws(() => cleanAction({ ...advance, entryId: crypto.randomUUID() }));
  assert.deepEqual(cleanAction({ ...advance, owner_id: crypto.randomUUID() }), advance);
  const base: Shelf = {
    entries: [],
    index: { episodes: {}, tags: [], links: {}, notes: {}, assignments: {} },
    organizer: null,
    cursor: "1",
    settingsVersion: null,
    minutes: 24,
  };
  const view = projectShelf(
    base,
    [add, advance, second].map((action) => ({ action })),
  );
  assert.equal(view.organizer?.books?.find((v) => v.id === b.id)?.chapter, 13.5);
  assert.equal(base.organizer, null);
  assert.deepEqual(applyBook(saved.books!, editBook(b, null)), []);
});
test("备份保留进度、摘录和记录，旧设置无法擦除书架，关联动画随 ID 重映射，表格防公式", () => {
  const b = create().book!;
  const book = editBook(
    b,
    {
      ...b,
      title: "=5+4",
      notes: [{ id: crypto.randomUUID(), body: "摘录", location: "第12话", day: "2026-06-02" }],
      chapter: 13,
    },
    true,
    day,
  ).book!;
  const animeId = crypto.randomUUID(),
    mapped = crypto.randomUUID();
  const linked = mapOrganizer(
    { ...emptyOrganizer(), books: [{ ...book, animeId }] },
    new Map([[animeId, mapped]]),
  );
  assert.equal(linked.books![0].animeId, mapped);
  const organizer = parseOrganizer({ ...emptyOrganizer(), books: [book] });
  const tables = emptyTables();
  const row = {
    minutes_per_episode: 24,
    version: 1,
    theme: "system",
    created_at: day.toISOString(),
    updated_at: day.toISOString(),
    organizer,
  };
  tables.user_settings.push(row);
  const doc = { schemaVersion: 2, exportedAt: day.toISOString(), tables };
  const plan = planRestore(doc, emptyTables());
  assert.deepEqual(plan.preview.invalid, []);
  assert.deepEqual(plan.changes.user_settings[0].organizer, organizer);
  const old = {
    ...doc,
    tables: {
      ...tables,
      user_settings: [{ ...row, minutes_per_episode: 25, organizer: emptyOrganizer() }],
    },
  };
  const conflict = planRestore(old, tables).preview.conflicts[0];
  const restore = planRestore(old, tables, new Set([conflict.key]));
  assert.deepEqual(restore.changes.user_settings[0].organizer, organizer);
  const csv = unzipSync(fullCsvZip(tables));
  assert.match(strFromU8(csv["reading.csv"]), /'=5\+4/);
  assert.match(strFromU8(csv["reading-notes.csv"]), /摘录/);
  assert.match(strFromU8(csv["reading-days.csv"]), /2026-06-02/);
});
