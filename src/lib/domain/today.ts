import { numberedEpisodes, validSeconds } from "./duration.ts";
import type { Entry } from "./library.ts";
import type { JournalIndex } from "./journal.ts";
import { airedCount, scheduleState, weekSchedule, type AirCount } from "./schedule.ts";

export type Pick = {
  entry: Entry;
  reason: string;
  backlog: string;
  debt: number | null;
  basis: AirCount["basis"];
  rank: number;
  updated: boolean;
  estimated: boolean;
  finished: boolean;
  playable: boolean;
};

const recent = (a: Pick, b: Pick) =>
  Date.parse(b.entry.last_watched_at ?? b.entry.created_at) -
    Date.parse(a.entry.last_watched_at ?? a.entry.created_at) ||
  a.entry.id.localeCompare(b.entry.id);

export function watchBoard(entries: Entry[], index: JournalIndex, today: string): Pick[] {
  const candidates = entries.filter(
    (e) => e.watch_status === "watching" || e.watch_status === "planned",
  );
  const slots =
    weekSchedule(candidates, index.episodes, today, today).days.find((day) => day.date === today)
      ?.slots ?? [];
  const updates = new Map(slots.map((slot) => [slot.entry.id, slot]));
  const picks: Pick[] = [];
  for (const entry of candidates) {
    const episodes = index.episodes[entry.id] ?? [];
    const slot = updates.get(entry.id);
    const state = scheduleState(entry, episodes, today);
    if (state === "upcoming" && (!slot || slot.estimated)) continue;
    const count = airedCount(entry, episodes, today);
    let debt = count.debt;
    if (debt === null && state === "finished" && entry.total_episodes !== null)
      debt = Math.max(0, entry.total_episodes - entry.watched_episodes);
    // Dated chapters take priority. A premiere date alone is a forecast.
    const premiere = !slot && entry.premiere_date === today && !episodes.some((ep) => ep.air_date);
    const updated = !!slot || premiere;
    const estimated = !!slot?.estimated || premiere;
    const reason = updated
      ? estimated
        ? "预计今日更新"
        : "今日更新"
      : debt !== null
        ? "有新集可追"
        : entry.watched_episodes
          ? "接着看"
          : "放送进度待确认";
    const prefix = count.basis === "estimated" ? "预计" : count.basis === "minimum" ? "至少" : "";
    const backlog = debt !== null && debt > 0 ? prefix + "攒了 " + debt + " 集" : "";
    const complete =
      entry.total_episodes !== null && entry.watched_episodes >= entry.total_episodes;
    // An undated manual title still belongs in the draw unless we know it's not out.
    const available =
      debt !== null ? debt > 0 : updated || !entry.premiere_date || entry.premiere_date <= today;
    picks.push({
      entry,
      reason,
      backlog,
      debt,
      basis: count.basis,
      updated,
      estimated,
      rank: updated ? Number(estimated) : debt !== null ? 2 : 3,
      finished: state === "finished",
      playable: !complete && available,
    });
  }
  return picks.sort((a, b) => a.rank - b.rank || (b.debt ?? 0) - (a.debt ?? 0) || recent(a, b));
}

export function pickLists(board: Pick[]) {
  const ready = board.filter((p) => p.playable);
  return {
    highlights: ready.filter((p) => p.updated || p.entry.watch_status === "watching").slice(0, 3),
    updates: board.filter((p) => p.updated),
    resume: ready
      .filter((p) => p.entry.watch_status === "watching" && p.entry.watched_episodes > 0)
      .sort(recent),
    backlog: ready
      .filter((p) => p.debt !== null && p.debt > 1)
      .sort((a, b) => b.debt! - a.debt! || recent(a, b)),
    ready,
  };
}

export function todayPicks(entries: Entry[], index: JournalIndex, today: string) {
  return pickLists(watchBoard(entries, index, today)).highlights;
}

export function drawPick(ready: Pick[], previous?: string) {
  const pool = ready.length > 1 ? ready.filter((p) => p.entry.id !== previous) : ready;
  return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
}

export type PlanItem = Pick & { count: number; seconds: number; approximate: boolean };

// Only plan contiguous episodes. Stop at an unaired installment or one beyond the budget,
// then try shorter episodes from other shows. Keep even a malformed 2-billion-episode entry bounded.
export function watchPlan(
  ready: Pick[],
  index: JournalIndex,
  today: string,
  minutes: number,
  fallbackMinutes = 24,
) {
  const result: PlanItem[] = [];
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) return result;
  let remaining = minutes * 60;
  const fallback = validSeconds(fallbackMinutes * 60) ?? 1440;
  for (const pick of ready) {
    const { entry, debt } = pick;
    if (!pick.playable || !remaining) continue;
    const episodes = numberedEpisodes(entry, index.episodes[entry.id] ?? []);
    const next = entry.watched_episodes + 1;
    const limit = Math.min(debt ?? 1, (entry.total_episodes ?? 2147483647) - next + 1, remaining);
    let seconds = 0,
      count = 0,
      approximate = false;
    for (; count < limit; count++) {
      const ep = episodes.get(next + count);
      if (ep?.air_date && ep.air_date > today) break;
      const length = validSeconds(ep?.duration_seconds);
      const duration = length ?? validSeconds(entry.average_duration_seconds) ?? fallback;
      if (duration > remaining) break;
      if (!length) approximate = true;
      remaining -= duration;
      seconds += duration;
    }
    if (count) result.push({ ...pick, count, seconds, approximate });
  }
  return result;
}
