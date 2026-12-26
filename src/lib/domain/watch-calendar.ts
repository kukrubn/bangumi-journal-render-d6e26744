import { shanghaiDay, type Entry } from "./library.ts";
import { moveDay, weekday } from "./schedule.ts";
import type { JournalIndex, Note, WatchEvent } from "./journal.ts";

export function monthStart(day: string, offset = 0) {
  const date = new Date(day.slice(0, 7) + "-01T00:00:00Z");
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 10);
}

export function monthGrid(day: string) {
  const first = monthStart(day);
  const last = moveDay(monthStart(day, 1), -1);
  return {
    leading: weekday(first) - 1,
    dates: Array.from({ length: Number(last.slice(-2)) }, (_, i) => moveDay(first, i)),
  };
}

type WatchedEpisode = { entry: Entry; event: WatchEvent; reviews: Note[] };

export function watchDays(entries: Entry[], index: JournalIndex) {
  const days = new Map<string, WatchedEpisode[]>();
  if (!index.watch_events?.length) return days;

  const byId = new Map(entries.map(entry => [entry.id, entry]));
  const reviews = new Map<string, Note[]>();
  for (const [entryId, notes] of Object.entries(index.notes)) {
    for (const note of notes) {
      if (note.episode_number === null || !note.body?.trim()) continue;
      const key = entryId + "/" + note.episode_number;
      const group = reviews.get(key);
      if (group) group.push(note);
      else reviews.set(key, [note]);
    }
  }
  for (const event of index.watch_events) {
    const entry = byId.get(event.entry_id);
    if (!entry) continue;
    const date = shanghaiDay(new Date(event.watched_at));
    const row = { entry, event, reviews: reviews.get(entry.id + "/" + event.episode_number) ?? [] };
    const group = days.get(date);
    if (group) group.push(row);
    else days.set(date, [row]);
  }
  for (const group of days.values()) {
    // Batch events share a timestamp. Their UUIDs are random and carry no viewing order.
    group.sort((a, b) => Date.parse(a.event.watched_at) - Date.parse(b.event.watched_at)
      || a.entry.id.localeCompare(b.entry.id) || a.event.episode_number - b.event.episode_number);
  }
  return days;
}
