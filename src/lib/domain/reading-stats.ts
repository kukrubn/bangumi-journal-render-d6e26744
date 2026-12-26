import { shanghaiDay } from "./library.ts";
import type { WatchEvent } from "./journal.ts";
import type { Book, Format, ReadingEvent, ReadingKind, ReadingStatus } from "./reading.ts";
import { monthGrid } from "./watch-calendar.ts";

export const formatLabels: Record<Format, string> = {
  jp_manga: "日漫",
  cn_manga: "国漫",
  kr_manga: "韩漫",
  light_novel: "轻小说",
  cn_web: "国产网文",
  jp_web: "日本网文",
  other: "其他",
};
export const readingLabels: Record<ReadingStatus, string> = {
  reading: "在读",
  planned: "想读",
  completed: "已读",
  on_hold: "搁置",
  dropped: "弃读",
};

// Chapter positions can include bonus chapters such as 12.5.
// Round at addition to avoid displaying floating point artifacts.
const addChapters = (a: number, b: number) => Math.round((a + b) * 100) / 100;

function rank(names: string[]) {
  const map = new Map<string, number>();
  for (const name of names) {
    const key = name.trim();
    if (key) map.set(key, (map.get(key) ?? 0) + 1);
  }
  return Array.from(map, ([name, count]) => ({ name, count })).sort(
    (a, b) => b.count - a.count || a.name.localeCompare(b.name, "zh-CN"),
  );
}

type Totals = Omit<ReadingEvent, "day">;
const zero = (): Totals => ({ chapters: 0, volumes: 0, minutes: 0, words: 0 });

function add(total: Totals, next: Totals) {
  total.chapters = addChapters(total.chapters, next.chapters);
  total.volumes += next.volumes;
  total.minutes += next.minutes;
  total.words += next.words;
}

// The current shelf may contain imports or manual corrections. Never infer
// daily activity from these totals, the book's timestamps or its status.
export function readingSummary(books: Book[], kind: ReadingKind) {
  const shelf = books.filter((book) => book.kind === kind);
  const statuses: Record<ReadingStatus, number> = {
    reading: 0,
    planned: 0,
    completed: 0,
    on_hold: 0,
    dropped: 0,
  };
  const ratings = Array.from({ length: 10 }, (_, index) => ({ name: String(index + 1), count: 0 }));
  const totals = zero();
  let rated = 0,
    scores = 0;
  for (const book of shelf) {
    statuses[book.status]++;
    add(totals, {
      chapters: book.chapter,
      volumes: book.volume,
      minutes: book.minutes,
      words: book.words,
    });
    if (book.rating !== null) {
      ratings[book.rating - 1].count++;
      rated++;
      scores += book.rating;
    }
  }
  return {
    ...totals,
    count: shelf.length,
    statuses,
    ratings,
    unrated: shelf.length - rated,
    average: rated ? scores / rated : null,
    formats: rank(shelf.map((book) => formatLabels[book.format])),
    authors: rank(shelf.map((book) => book.author ?? "")),
    tags: rank(shelf.flatMap((book) => [...new Set(book.tags.map((t) => t.trim()))])),
  };
}

export type Activity = { episodes: number; manga: Totals; novel: Totals };
const blank = (): Activity => ({ episodes: 0, manga: zero(), novel: zero() });
type RecordedDay = Activity & { works: Set<string> };

// Intensity counts distinct works per day. A volume, an episode and a minute
// have no common unit, and recording multiple fields must not inflate intensity.
export function activityDays(books: Book[], events: WatchEvent[]) {
  const days = new Map<string, RecordedDay>();
  function on(day: string, work: string) {
    let row = days.get(day);
    if (!row) {
      row = { ...blank(), works: new Set() };
      days.set(day, row);
    }
    row.works.add(work);
    return row;
  }
  for (const event of events) {
    on(shanghaiDay(new Date(event.watched_at)), "anime/" + event.entry_id).episodes++;
  }
  for (const book of books) {
    for (const event of book.events) {
      if (event.chapters || event.volumes || event.minutes || event.words) {
        add(on(event.day, book.kind + "/" + book.id)[book.kind], event);
      }
    }
  }
  return days;
}

export function yearActivity(days: ReturnType<typeof activityDays>, year: string) {
  const total = blank();
  let active = 0,
    longest = 0,
    streak = 0;
  const months = Array.from({ length: 12 }, (_, i) => {
    const first = year + "-" + String(i + 1).padStart(2, "0") + "-01";
    const { leading, dates } = monthGrid(first);
    const records: { day: string; activity: Activity }[] = [];
    const heat = dates.map((day) => {
      const data = days.get(day);
      if (!data) {
        streak = 0;
        return 0;
      }
      active++;
      longest = Math.max(longest, ++streak);
      total.episodes += data.episodes;
      add(total.manga, data.manga);
      add(total.novel, data.novel);
      records.push({ day, activity: data });
      return Math.min(3, data.works.size);
    });
    return { number: i + 1, leading, heat, records };
  });
  return { total, active, longest, months };
}
