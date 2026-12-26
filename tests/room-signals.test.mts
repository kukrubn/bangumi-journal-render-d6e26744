import { test } from "node:test";
import assert from "node:assert/strict";
import { atmosphere, roomSignals, signalText } from "../src/lib/domain/room-signals.ts";
import { defaultReminders } from "../src/lib/domain/notifications.ts";
import { newBook } from "../src/lib/domain/reading.ts";
import { emptyExtra } from "../src/lib/domain/reading-extra.ts";
import type { Pick as WatchPick } from "../src/lib/domain/today.ts";

test("The scenery follows the device clock and respects fixed light and season choices", () => {
  const auto = (month: number, hour: number) =>
    atmosphere(new Date(2026, month - 1, 12, hour), "auto", "auto");
  assert.deepEqual(auto(2, 5), { light: "night", season: "winter" });
  assert.deepEqual(auto(3, 6), { light: "day", season: "spring" });
  assert.deepEqual(auto(7, 15), { light: "day", season: "summer" });
  assert.deepEqual(auto(9, 16), { light: "evening", season: "autumn" });
  assert.deepEqual(auto(12, 19), { light: "night", season: "winter" });
  assert.deepEqual(atmosphere(new Date(2026, 0, 1, 20), "day", "summer"), {
    light: "day",
    season: "summer",
  });
});

test("Room updates separate forecasts, recent chapters and stockpiles, respecting quiet hours", () => {
  const today = "2026-12-26",
    now = new Date("2026-12-26T16:15:00+08:00");
  const schedule = { ...emptyExtra(), anchor: today, cadence: "weekly" as const };
  const events = [{ day: today, chapters: 1, volumes: 0, minutes: 25, words: 30 }];
  const manga = { ...newBook("manga"), extra: schedule };
  const book = {
    ...newBook("novel"),
    chapter: 3,
    latestChapter: 6,
    extra: { ...schedule, goal: 3 },
    events,
  };
  const books = [
    manga,
    book,
    { ...manga, latestChapter: 1, extra: { ...schedule, updates: [{ day: today, chapter: 1 }] } },
    { ...book, events: [], latestChapter: 4 },
    { ...manga, status: "completed" as const },
  ];
  const board = ["a", "b", "c"].map((id, i) => ({
    entry: { id },
    updated: true,
    estimated: i === 1,
    playable: true,
  })) as WatchPick[];
  const reminders = { ...defaultReminders(), muted: ["c"] };
  const result = roomSignals(board, books, reminders, today, now);
  assert.equal(signalText(result.anime), "1 部有更新，1 部预计今日更新");
  assert.equal(signalText(result.manga), "1 部有更新，1 部预计今日更新");
  assert.equal(signalText(result.novel), "1 部养书达标");
  const quiet = roomSignals(
    board,
    books,
    { ...reminders, quiet: { start: "16:00", end: "18:00" } },
    today,
    now,
  );
  for (const group of [quiet.anime, quiet.manga, quiet.novel]) assert.equal(signalText(group), "");
  assert.equal(quiet.minutes, 25);
  assert.equal(quiet.read, 1);
});
