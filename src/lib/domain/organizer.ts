import { applyBook, parseBooks, type Book, type BookAction } from "./reading.ts";
import { AppError, record } from "./library.ts";
import { parseSeries, type SeriesGroup } from "./series.ts";
import { defaultReminders, parseReminders, type ReminderPreferences } from "./notifications.ts";

export type Organizer = { books?: Book[]; series: SeriesGroup[]; reminders: ReminderPreferences };
export type Preferences = {
  minutes: number;
  settingsVersion: number | null;
  organizer?: Organizer | null;
};

export const emptyOrganizer = (): Organizer => ({ series: [], reminders: defaultReminders() });

export function parseOrganizer(raw: unknown): Organizer {
  const data = record(raw);
  if (
    Object.keys(data).some((k) => !["series", "reminders", "books"].includes(k)) ||
    !Object.hasOwn(data, "series") ||
    !Object.hasOwn(data, "reminders")
  )
    throw new AppError(422, "系列或通知设置格式不正确");
  const next: Organizer = {
    ...(data.books !== undefined ? { books: parseBooks(data.books) } : {}),
    series: parseSeries(data.series),
    reminders: parseReminders(data.reminders),
  };
  if (
    new TextEncoder().encode(JSON.stringify({ series: next.series, reminders: next.reminders }))
      .length > 950000
  )
    throw new AppError(422, "系列和提醒设置已接近容量上限，请先精简记录");
  return next;
}

// Deleted titles are not part of the shelf. A restore can also map one source
// UUID to an existing title identified by its Bangumi ID in another account.
export function mapOrganizer(value: Organizer, ids: ReadonlyMap<string, string>): Organizer {
  const mapIds = (list: string[]) => list.flatMap((id) => ids.get(id) ?? []);
  return {
    ...(value.books
      ? {
          books: value.books.map((b) =>
            b.animeId ? { ...b, animeId: ids.get(b.animeId) ?? null } : b,
          ),
        }
      : {}),
    series: value.series.map((group) => ({ ...group, entryIds: mapIds(group.entryIds) })),
    reminders: {
      ...value.reminders,
      muted: mapIds(value.reminders.muted),
      read: value.reminders.read.flatMap((key) => {
        const target = ids.get(key.slice(0, 36));
        return target ? [target + key.slice(36)] : [];
      }),
    },
  };
}
export function updateReading(value: Organizer | null | undefined, action: BookAction) {
  const organizer = value ?? emptyOrganizer();
  const books = applyBook(organizer.books ?? [], action);
  if (books === organizer.books) return organizer;
  if (books.length > 3000) throw new AppError(422, "书架最多可记录 3000 部作品");
  // The action is already validated. Do not deserialize the rest of a large
  // bookshelf every time the offline overlay replays a single change.
  return { ...organizer, books };
}
