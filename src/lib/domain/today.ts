import { type Entry } from "./library.ts";
import type { JournalIndex } from "./journal.ts";
import { airedCount, scheduleState, weekSchedule } from "./schedule.ts";

export function todayPicks(entries: Entry[], index: JournalIndex, today: string) {
  const candidates = entries.filter(
    (entry) =>
      (entry.watch_status === "watching" || entry.watch_status === "planned") &&
      (entry.total_episodes === null || entry.watched_episodes < entry.total_episodes),
  );
  const slots =
    weekSchedule(candidates, index.episodes, today, today).days.find((day) => day.date === today)
      ?.slots ?? [];
  const updates = new Map(slots.map((slot) => [slot.entry.id, slot]));
  const picks = [];
  for (const entry of candidates) {
    const episodes = index.episodes[entry.id] ?? [];
    const slot = updates.get(entry.id);
    if (!slot && entry.watch_status !== "watching") continue;
    const state = scheduleState(entry, episodes, today);
    if (state === "upcoming" && (!slot || slot.estimated)) continue;
    const count = airedCount(entry, episodes, today);
    let debt = count.debt;
    if (debt === null && state === "finished" && entry.total_episodes !== null)
      debt = entry.total_episodes - entry.watched_episodes;
    if (debt === 0 || (!slot && debt === null && !entry.watched_episodes)) continue;
    const reason = slot
      ? slot.estimated
        ? "预计今日更新"
        : "今日更新"
      : debt !== null
        ? "有新集可追"
        : "接着看";
    const prefix = count.basis === "estimated" ? "预计" : count.basis === "minimum" ? "至少" : "";
    const backlog = debt !== null && debt > 0 ? prefix + "攒了 " + debt + " 集" : "";
    picks.push({
      entry,
      reason,
      backlog,
      debt,
      rank: slot ? Number(slot.estimated) : debt !== null ? 2 : 3,
    });
  }
  return picks
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        (b.debt ?? 0) - (a.debt ?? 0) ||
        Date.parse(b.entry.last_watched_at ?? b.entry.created_at) -
          Date.parse(a.entry.last_watched_at ?? a.entry.created_at) ||
        a.entry.id.localeCompare(b.entry.id),
    )
    .slice(0, 3);
}
