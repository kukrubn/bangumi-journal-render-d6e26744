import test from "node:test";
import assert from "node:assert/strict";
import { newBook, editBook, parseBook } from "../src/lib/domain/reading.ts";
import {
  emptyExtra,
  nextRelease,
  parseExtra,
  parseVolume,
  readingPlan,
  trackReleases,
} from "../src/lib/domain/reading-extra.ts";

test("双周锚点及月末回退均保持原定更新日", () => {
  const rec = { ...emptyExtra(), cadence: "biweekly" as const, anchor: "2026-02-03" };
  assert.equal(nextRelease(rec, "2026-02-01"), "2026-02-03");
  assert.equal(nextRelease(rec, "2026-02-03"), "2026-02-03");
  assert.equal(nextRelease(rec, "2026-02-04"), "2026-02-17");
  const monthly = { ...rec, cadence: "monthly" as const, anchor: "2024-01-31" };
  assert.equal(nextRelease(monthly, "2024-02-28"), "2024-02-29");
  assert.equal(nextRelease(monthly, "2026-02-28"), "2026-02-28");
  assert.equal(nextRelease(monthly, "2026-02-28", 1), "2026-03-31");
  assert.equal(nextRelease(monthly, "2026-03-30"), "2026-03-31");
  assert.equal(nextRelease(monthly, "2026-12-26", 2), "2027-02-28");
  assert.equal(nextRelease(monthly, "2026-03-01", 1e10), null);
});

test("预计更新与实际积攒分开，目标静音和更新记录生效", () => {
  const today = "2026-12-26";
  const extra = { ...emptyExtra(), cadence: "weekly" as const, anchor: today, goal: 4 };
  const book = { ...newBook("manga"), chapter: 12.5, latestChapter: 14, extra };
  const initial = readingPlan(book, today);
  assert.equal(initial.unread, 2);
  assert(initial.quiet && initial.dueToday && !initial.ready && !initial.notify);
  assert.equal(initial.eta, "2027-01-02");
  const updated = trackReleases(book, { ...book, latestChapter: 15 }, today);
  assert.equal(readingPlan(updated, today).eta, "2027-01-02");
  const met = trackReleases(updated, { ...updated, latestChapter: 16 }, today);
  const ready = readingPlan(met, today);
  assert(ready.ready && ready.notify && !ready.quiet);
  assert.equal(met.extra?.updates.length, 1);
  assert(!readingPlan({ ...met, status: "completed" }, today).notify);
  const pause = trackReleases(updated, { ...updated, publication: "hiatus" }, today);
  assert.equal(readingPlan(pause, today).next, null);
  assert.equal(readingPlan(pause, today).eta, null);
  const resumed = trackReleases(pause, { ...pause, publication: "ongoing" }, today);
  assert.deepEqual(
    resumed.extra?.pauses.map((p) => p.paused),
    [true, false],
  );
  assert.equal(resumed.extra?.updates.length, 0);
  assert.equal(readingPlan({ ...updated, totalChapters: 15 }, today).eta, null);
  assert.equal(
    readingPlan({ ...updated, publication: "finished", totalChapters: 20 }, today).unread,
    8,
  );
});

test("不定期更新用两次有效上报估算达标时间，字数估算不计入实际阅读", () => {
  const base = {
    ...newBook("novel"),
    chapter: 1,
    extra: parseExtra({ goal: 16000, goalUnit: "words", wordsPerChapter: 2000 }),
  };
  const first = trackReleases(base, { ...base, latestChapter: 3 }, "2026-01-01");
  const recent = trackReleases(first, { ...first, latestChapter: 5 }, "2026-01-05");
  const plan = readingPlan(recent, "2026-01-05");
  assert.equal(plan.amount, 8000);
  assert.equal(plan.eta, "2026-01-13");
  assert.equal(recent.words, 0);
  const correction = trackReleases(recent, { ...recent, latestChapter: 4 }, "2026-01-07");
  assert.equal(readingPlan(correction, "2026-01-07").eta, null);
  assert.throws(() => parseExtra({ goal: 1000, goalUnit: "words" }));
  assert.throws(() => parseExtra({ cadence: "weekly" }));
  assert.throws(() => parseExtra({ cadence: "monthly", anchor: "2026-02-29" }));
  assert.throws(() => parseExtra({ lastReadAt: "yesterday" }));
});

test("分卷书签、持有和评分独立保存；拒绝重复标识、危险封面和越界页码", () => {
  const v = {
    id: crypto.randomUUID(),
    label: "第 4.5 卷",
    kind: "extra" as const,
    status: "reading" as const,
    rating: 8,
    owned: true,
    cover: null,
    date: "2026-08-01",
    review: "特典",
    page: 8,
    pages: 60,
  };
  assert.deepEqual(parseVolume(v), v);
  const base = { ...newBook("novel"), title: "雨后的庭院", chapter: 12, volume: 4 };
  const b = editBook(undefined, base).book!;
  const updated = editBook(b, { ...b, extra: parseExtra({ volumes: [v] }) }, false).book!;
  assert.deepEqual(parseBook(updated).extra?.volumes, [v]);
  assert.equal(updated.volume, 4);
  assert.equal(updated.events.length, 0);
  assert.throws(() => parseExtra({ volumes: [v, v] }));
  for (const invalid of [
    { status: "lost" },
    { owned: 0 },
    { page: 61 },
    { date: "2026-02-29" },
    { cover: "javascript:alert(0)" },
    { rating: 11 },
    { label: " " },
  ])
    assert.throws(() => parseVolume({ ...v, ...invalid }));
});
