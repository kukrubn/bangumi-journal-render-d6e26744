import { inQuietHours, type ReminderPreferences } from "./notifications.ts";
import type { Pick as WatchPick } from "./today.ts";
import type { Book } from "./reading.ts";
import { readingPlan } from "./reading-extra.ts";

export const roomLights = { auto: "跟随本机时间", day: "晴昼", evening: "黄昏", night: "星夜" };
export const roomSeasons = {
  auto: "跟随月份",
  spring: "春樱",
  summer: "夏萤",
  autumn: "秋叶",
  winter: "冬雪",
};

export function atmosphere(
  now: Date,
  light: keyof typeof roomLights,
  season: keyof typeof roomSeasons,
) {
  const hour = now.getHours();
  const month = now.getMonth() + 1;
  return {
    light:
      light !== "auto" ? light : hour < 6 || hour >= 19 ? "night" : hour < 16 ? "day" : "evening",
    season:
      season !== "auto"
        ? season
        : month < 3 || month === 12
          ? "winter"
          : month < 6
            ? "spring"
            : month < 9
              ? "summer"
              : "autumn",
  } as const;
}

const counts = () => ({ updated: 0, expected: 0, ready: 0 });

export function signalText({ updated, expected, ready }: ReturnType<typeof counts>) {
  return [
    updated && updated + " 部有更新",
    expected && expected + " 部预计今日更新",
    ready && ready + " 部养书达标",
  ]
    .filter(Boolean)
    .join("，");
}

export function roomSignals(
  board: WatchPick[],
  books: Book[],
  reminders: ReminderPreferences,
  today: string,
  now: Date,
) {
  const quiet = inQuietHours(reminders.quiet, now);
  const muted = new Set(reminders.muted);
  const anime = counts(),
    manga = counts(),
    novel = counts();
  let minutes = 0,
    read = 0;
  if (!quiet) {
    for (const p of board) {
      if (p.updated && p.playable && !muted.has(p.entry.id)) {
        if (p.estimated) anime.expected++;
        else anime.updated++;
      }
    }
  }
  for (const book of books) {
    const record = book.events.find((e) => e.day === today);
    if (record) {
      minutes += record.minutes;
      read++;
    }
    if (quiet) continue;
    const p = readingPlan(book, today);
    if (!p.notify) continue;
    const group = book.kind === "manga" ? manga : novel;
    if (p.ready) group.ready++;
    else if (p.updatedToday) {
      if (p.unread) group.updated++;
    } else if (p.dueToday) group.expected++;
  }
  return { anime, manga, novel, read, minutes };
}
