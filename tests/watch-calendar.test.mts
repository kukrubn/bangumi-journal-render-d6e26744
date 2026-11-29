import test from "node:test";
import assert from "node:assert/strict";
import { cleanManual, type Entry } from "../src/lib/domain/library.ts";
import type { JournalIndex, Note, WatchEvent } from "../src/lib/domain/journal.ts";
import { monthGrid, monthStart, watchDays } from "../src/lib/domain/watch-calendar.ts";

const entry: Entry = {
  ...cleanManual({ title_cn: "旧片单", watched_episodes: 7 }),
  id: "show", owner_id: "owner", version: 2, bangumi_id: null,
  last_watched_at: "2026-12-31T15:59:00Z", created_at: "", updated_at: "",
  metadata_fetched_at: null, schedule_fetched_at: null, calendar_seen_on: null, locked_fields: [],
};
const index: JournalIndex = { notes: {}, links: {}, episodes: {}, assignments: {}, tags: [] };
const event = (episode: number, watched_at: string): WatchEvent => ({
  id: "event-" + episode, entry_id: entry.id, episode_number: episode, watched_at,
});
const note = (id: string, episode_number: number | null, body: string | null): Note => ({
  id, episode_number, body, position_seconds: null, version: 1, created_at: "2026-12-30T00:00:00Z",
});

test("月历跨年并按周一排版，闰年二月包含 29 日", () => {
  assert.equal(monthStart("2026-12-31", 1), "2027-01-01");
  assert.equal(monthStart("2027-01-31", -1), "2026-12-01");
  assert.equal(monthGrid("2024-02-29").leading, 3);
  assert.equal(monthGrid("2024-02-02").dates.at(-1), "2024-02-29");
  assert.equal(monthGrid("2025-02-10").dates.length, 28);
});

test("保留旧进度，手工进度与短评创建日期不产生观看日期", () => {
  assert.equal(watchDays([entry], { ...index, notes: { show: [note("n", 7, "好看")] } }).size, 0);
  assert.equal(watchDays([{ ...entry, watched_episodes: 90 }], { ...index, watch_events: [] }).size, 0);
});

test("按上海午夜分年归档，按观看先后列出，只关联同部同集的有正文短评", () => {
  const events = [
    event(8, "2026-12-31T15:59:59.999Z"),
    event(10, "2027-01-01T09:10:00+08:00"),
    event(9, "2026-12-31T16:00:00.000Z"),
  ];
  const notes = {
    show: [note("review-1", 8, "跨年回"), note("review-2", 8, "结尾"), note("bookmark", 8, null),
      note("whole-show", null, "总评"), note("other-episode", 7, "上一集")],
    another: [note("other-show", 8, "另一部")],
  };
  const days = watchDays([entry], { ...index, notes, watch_events: events });
  const before = days.get("2026-12-31")!;
  assert.deepEqual(before.map(row => row.event.episode_number), [8]);
  assert.deepEqual(before[0].reviews.map(n => n.id), ["review-1", "review-2"]);
  assert.deepEqual(days.get("2027-01-01")!.map(row => row.event.episode_number), [9, 10]);
  const afterUndo = watchDays([entry], { ...index, notes, watch_events: events.slice(1) });
  assert.equal(afterUndo.has("2026-12-31"), false);
});
