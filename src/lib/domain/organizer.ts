import { AppError, record } from "./library.ts";
import { parseSeries, type SeriesGroup } from "./series.ts";
import { defaultReminders, parseReminders, type ReminderPreferences } from "./notifications.ts";

export type Organizer = { series: SeriesGroup[]; reminders: ReminderPreferences };
export type Preferences = {
  minutes: number;
  settingsVersion: number | null;
  organizer?: Organizer | null;
};

export const emptyOrganizer = (): Organizer => ({ series: [], reminders: defaultReminders() });

export function parseOrganizer(raw: unknown): Organizer {
  const data = record(raw);
  if (
    Object.keys(data).length !== 2 ||
    !Object.hasOwn(data, "series") ||
    !Object.hasOwn(data, "reminders")
  )
    throw new AppError(422, "系列或通知设置格式不正确");
  const next = { series: parseSeries(data.series), reminders: parseReminders(data.reminders) };
  if (new TextEncoder().encode(JSON.stringify(next)).length > 950000)
    throw new AppError(422, "设置过大，请减少系列或已读记录");
  return next;
}

// Deleted titles are not part of the shelf. A restore can also map one source
// UUID to an existing title identified by its Bangumi ID in another account.
export function mapOrganizer(value: Organizer, ids: ReadonlyMap<string, string>): Organizer {
  const mapIds = (list: string[]) => list.flatMap((id) => ids.get(id) ?? []);
  return {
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
