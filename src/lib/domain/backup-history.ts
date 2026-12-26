import { emptyTables, planRestore, type BackupFile } from "./backup.ts";
import type { Organizer } from "./organizer.ts";
import { AppError } from "./library.ts";

export const intervals = { off: "关闭", daily: "每天", weekly: "每周" };
export type Interval = keyof typeof intervals;
export const historyLimit = 7;
const day = 86_400_000;
const retryDelay = 15 * 60_000;

export type Version = {
  id: string;
  saved: number;
  file: Blob;
  manual: boolean;
  anime: number;
  books: number;
};
export type History = {
  revision: number;
  interval: Interval;
  next: number | null;
  failure?: { at: number; reason: string };
  versions: Version[];
};

export const emptyHistory = (): History => ({
  revision: 0,
  interval: "off",
  next: null,
  versions: [],
});
function nextDate(interval: Interval, from: number) {
  return interval === "off" ? null : from + day * (interval === "weekly" ? 7 : 1);
}

export function changeInterval(history: History, interval: Interval, now: number): History {
  const next =
    interval === "off"
      ? null
      : history.interval === "off" || !history.versions.length
        ? now
        : nextDate(interval, history.versions[0].saved);
  return { ...history, interval, next, failure: undefined };
}

export function dueAt(history: History) {
  if (history.interval === "off" || history.next === null) return null;
  return Math.max(history.next, history.failure ? history.failure.at + retryDelay : 0);
}

export function addVersion(history: History, version: Version): History {
  return {
    ...history,
    versions: [version, ...history.versions].slice(0, historyLimit),
    failure: undefined,
    next: nextDate(history.interval, version.saved),
  };
}

// A partial/error response must never replace a known-good version.
export async function inspectBackup(file: Blob, uid?: string) {
  try {
    const data: BackupFile = JSON.parse(await file.text());
    if (data.schemaVersion !== 2 || planRestore(data, emptyTables()).preview.invalid.length)
      throw new Error();
    for (const rows of Object.values(data.tables)) {
      if (rows.some((r) => r.owner_id != null && r.owner_id !== uid)) throw new Error();
    }
    return {
      anime: data.tables.library_entries.length,
      books: (data.tables.user_settings[0]?.organizer as Organizer | null)?.books?.length ?? 0,
    };
  } catch {
    throw new AppError(422, "备份内容不完整或无法验证，已保留原有版本。");
  }
}
