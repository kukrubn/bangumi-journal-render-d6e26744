import { title, type Entry } from "./library.ts";
import type { Episode } from "./journal.ts";

export const validSeconds = (value: unknown): number | null =>
  typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 2147483647
    ? value
    : null;

// Unqualified numbers and ranges have no reliable unit or exact length.
export function parseCatalogLength(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const raw = value.trim().normalize("NFKC");
  if (/^(?:\d+:[0-5]\d:[0-5]\d|\d+:[0-5]\d)$/.test(raw))
    return validSeconds(raw.split(":").reduce((total, part) => total * 60 + Number(part), 0));
  const unit = /^(\d+(?:\.\d+)?)\s*(分钟|分鐘|分|min(?:ute)?s?|秒|s(?:ec(?:ond)?s?)?)$/i.exec(raw);
  if (!unit) return null;
  return validSeconds(Number(unit[1]) * (/^(?:秒|s)/i.test(unit[2]) ? 1 : 60));
}

export type DurationRow = {
  id: string;
  title: string;
  cover_url: string | null;
  watched: number;
  totalSeconds: number | null;
  averageSeconds: number | null;
  exactCount: number;
  estimatedCount: number;
  missingCount: number;
  episodes: { number: number; title: string | null; seconds: number | null }[];
};
type DurationEntry = Pick<
  Entry,
  | "id"
  | "title_cn"
  | "title_original"
  | "cover_url"
  | "watched_episodes"
  | "total_episodes"
  | "average_duration_seconds"
>;

export function numberedEpisodes(entry: Pick<Entry, "total_episodes">, schedule: Episode[]) {
  const byNumber = new Map<number, Episode | null>();
  // A complete consecutive catalogue can use absolute numbering across seasons.
  const ordered = [...schedule].sort((a, b) => a.sort_no - b.sort_no);
  const offset =
    ordered.length &&
    ordered.length === entry.total_episodes &&
    Number.isInteger(ordered[0].sort_no) &&
    ordered[0].sort_no > 1 &&
    ordered.every((ep, i) => ep.episode_no == null && ep.sort_no === ordered[0].sort_no + i)
      ? ordered[0].sort_no - 1
      : 0;
  for (const ep of ordered) {
    const n = ep.episode_no ?? ep.sort_no - offset;
    if (!Number.isInteger(n) || n < 1 || n > 2147483647) continue;
    // Two catalogue rows claiming the same local episode do not identify its length.
    byNumber.set(n, byNumber.has(n) ? null : ep);
  }
  return byNumber;
}

export function rankDurations(
  entries: DurationEntry[],
  index: Record<string, Episode[]>,
): DurationRow[] {
  const rows: DurationRow[] = [];
  for (const entry of entries) {
    const watched = entry.watched_episodes;
    if (watched === 0) continue;
    const byNumber = numberedEpisodes(entry, index[entry.id] ?? []);
    const episodes = [...byNumber]
      .flatMap(([number, ep]) =>
        !ep || number > watched
          ? []
          : [{ number, title: ep.title ?? null, seconds: validSeconds(ep.duration_seconds) }],
      )
      .sort((a, b) => a.number - b.number);
    const known = episodes.filter((ep) => ep.seconds !== null);
    const averageSeconds = validSeconds(entry.average_duration_seconds);
    const estimatedCount = averageSeconds === null ? 0 : watched - known.length;
    const total =
      known.reduce((sum, ep) => sum + ep.seconds!, 0) + estimatedCount * (averageSeconds ?? 0);
    rows.push({
      id: entry.id,
      title: title(entry),
      cover_url: entry.cover_url,
      watched,
      episodes,
      averageSeconds,
      exactCount: known.length,
      estimatedCount,
      missingCount: watched - known.length - estimatedCount,
      totalSeconds: total || null,
    });
  }
  return rows.sort(
    (a, b) =>
      (b.totalSeconds ?? -1) - (a.totalSeconds ?? -1) ||
      a.title.localeCompare(b.title, "zh-CN") ||
      a.id.localeCompare(b.id),
  );
}
