import { AppError, integer, isoDate, shanghaiDay, uuid, version, type Entry } from "./library.ts";

export type RecordingMode = "advance" | "history" | "correct";
export function watchRange(p: Record<string, unknown>, today = shanghaiDay()) {
  const first = integer(p.first, 1, 2147483647, "起始集");
  const last = integer(p.last, 1, 2147483647, "结束集");
  const day = isoDate(p.day);
  const mode = p.mode;
  if (!day || day < "1900-01-01" || day > today)
    throw new AppError(422, "请选择有效的观看日期，不能晚于今天");
  if (!first || !last || first > last || last - first >= 500)
    throw new AppError(422, "请按顺序填写集数，一次最多记录 500 集");
  if (!(mode === "advance" || mode === "history" || (mode === "correct" && first === last)))
    throw new AppError(422, "记录方式无效");
  return {
    first,
    last,
    day,
    mode,
    version: version(p.version),
    eventId: mode === "correct" ? uuid(p.eventId) : null,
  };
}
export function historyResult(entry: Entry, mode: string, affected: number, versionAfter: number) {
  const advanced = mode === "advance" && affected > 0 && entry.version === versionAfter;
  return {
    entry,
    affected,
    advanced,
    suggestCompletion:
      advanced && entry.watched_episodes === entry.total_episodes && entry.watch_status !== "completed",
  };
}
