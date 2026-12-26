import { AppError, isoDate, record, shanghaiDay, uuid, type Entry } from "./library.ts";
import type { JournalIndex } from "./journal.ts";
import type { Pick } from "./today.ts";

export type ReminderPreferences = {
  muted: string[];
  read: string[];
  quiet: { start: string; end: string } | null;
  threshold: number;
};
export function defaultReminders(): ReminderPreferences {
  return { muted: [], read: [], quiet: null, threshold: 5 };
}

const clock = (v: unknown): v is string =>
  typeof v === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v);
const labels = {
  premiere: "开播",
  release: "新集",
  finished: "完结",
  backlog: "攒番",
  idle: "久未观看",
};
type Kind = keyof typeof labels;

function readKey(v: unknown) {
  if (typeof v !== "string" || v.length > 64) return false;
  const [id, kind, mark, ...extra] = v.split(":");
  if (!uuid(id) || !Object.hasOwn(labels, kind) || !mark || extra.length) return false;
  return kind === "backlog"
    ? /^[1-9]\d{0,9}$/.test(mark) && Number(mark) <= 2147483647
    : !!isoDate(mark);
}
export function parseReminders(raw: unknown): ReminderPreferences {
  const p = record(raw);
  if (
    Object.keys(p).length !== 4 ||
    !Array.isArray(p.muted) ||
    p.muted.length > 1000 ||
    !p.muted.every(uuid) ||
    !Array.isArray(p.read) ||
    p.read.length > 3000 ||
    !p.read.every(readKey) ||
    typeof p.threshold !== "number" ||
    !Number.isInteger(p.threshold) ||
    p.threshold < 1 ||
    p.threshold > 100
  )
    throw new AppError(422, "提醒设置无效，请检查静音列表、已读记录和攒番集数");
  let quiet = null;
  if (p.quiet !== null) {
    const q = record(p.quiet);
    if (Object.keys(q).length !== 2 || !clock(q.start) || !clock(q.end) || q.start === q.end)
      throw new AppError(422, "请设置不同的免打扰起止时间");
    quiet = { start: q.start, end: q.end };
  }
  // UUIDs from JSON exports may use either casing. The shelf uses lowercase.
  const muted = p.muted.map((id: string) => id.toLowerCase());
  const read = p.read.map((key: string) => key.toLowerCase());
  if (new Set(muted).size !== muted.length || new Set(read).size !== read.length)
    throw new AppError(422, "静音列表或已读记录包含重复条目");
  return { muted, read, quiet, threshold: p.threshold };
}

const localTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Shanghai",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
export function inQuietHours(quiet: ReminderPreferences["quiet"], now = new Date()) {
  if (!quiet) return false;
  const time = localTime.format(now);
  return quiet.start < quiet.end
    ? time >= quiet.start && time < quiet.end
    : time >= quiet.start || time < quiet.end;
}

export type Reminder = {
  id: string;
  entry: Entry;
  kind: Kind;
  label: string;
  text: string;
  read: boolean;
};

// A live inbox is derived from the same schedule as the calendar, including offline.
// Keep read markers stable across progress updates until a different episode is released.
export function reminders(
  board: Pick[],
  index: JournalIndex,
  today: string,
  value: ReminderPreferences,
): Reminder[] {
  const todayMs = Date.parse(today);
  const daysAgo = (day: string) => Math.round((todayMs - Date.parse(day)) / 86400000);
  const recent = (day: string | null): day is string => !!day && day <= today && daysAgo(day) < 7;
  const muted = new Set(value.muted),
    seen = new Set(value.read);
  const result: Reminder[] = [];
  for (const pick of board) {
    const { entry, debt, backlog, finished, estimated } = pick;
    if (muted.has(entry.id) || !pick.playable) continue;
    const add = (kind: Kind, mark: string | number, text: string) => {
      const id = entry.id + ":" + kind + ":" + mark;
      result.push({ id, kind, entry, label: labels[kind], text, read: seen.has(id) });
    };
    let latest: string | null = null,
      count = 0,
      first: string | null = null;
    for (const episode of index.episodes[entry.id] ?? []) {
      const day = episode.air_date;
      if (!day || day > today) continue;
      if ((episode.episode_no ?? episode.sort_no) === 1) first = day;
      if (!latest || day > latest) {
        latest = day;
        count = 1;
      } else if (day === latest) count++;
    }
    const when = (day: string) =>
      day === today ? "今天" : day.slice(5).replace("-", " 月 ") + " 日";
    const start = first ?? entry.premiere_date;
    const end = entry.end_date ?? latest;
    if (finished && recent(end)) {
      add("finished", end, when(end) + "已完结，可以一口气看完");
    } else if (estimated) {
      const premiere = start === today;
      add(premiere ? "premiere" : "release", today, premiere ? "预计今天开播" : "预计今天更新");
    } else if (recent(latest) && latest !== start) {
      add("release", latest, when(latest) + "更新了 " + count + " 集");
    } else if (recent(start)) {
      add("premiere", start, (first ? "" : "预计") + when(start) + "开播");
    }
    if (debt !== null && debt >= value.threshold && entry.watch_status === "watching")
      add("backlog", debt + entry.watched_episodes, backlog + "，可以补番了");
    if (entry.watch_status === "watching" && entry.last_watched_at) {
      const last = new Date(entry.last_watched_at);
      if (Number.isFinite(last.getTime())) {
        const day = shanghaiDay(last),
          days = daysAgo(day);
        if (days >= 30)
          add(
            "idle",
            day,
            days + " 天没看了，下次从第 " + (entry.watched_episodes + 1) + " 集继续",
          );
      }
    }
  }
  return result.sort((a, b) => Number(a.read) - Number(b.read));
}

export function markRead(value: ReminderPreferences, ids: string[]): ReminderPreferences {
  if (ids.length > 3000) throw new AppError(422, "提醒超过 3000 条，请分批标记");
  return { ...value, read: [...new Set([...ids, ...value.read])].slice(0, 3000) };
}
