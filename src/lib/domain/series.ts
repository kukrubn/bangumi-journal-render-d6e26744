import { AppError, record, uuid, type Entry } from "./library.ts";
import { preview, type SubjectPreview } from "./bangumi.ts";

export type SeriesGroup = { id: string; name: string; entryIds: string[] };
export type RelatedAnime = SubjectPreview & { relation: string };

export function parseSeries(raw: unknown): SeriesGroup[] {
  if (!Array.isArray(raw) || raw.length > 500) throw new AppError(422, "系列列表无效或超过 500 组");
  const ids = new Set<string>();
  let count = 0;
  return Array.from(raw, (item) => {
    const row = record(item);
    if (Object.keys(row).some((key) => !["id", "name", "entryIds"].includes(key)))
      throw new AppError(422, "系列中包含未知字段");
    const id = uuid(row.id).toLowerCase();
    if (ids.has(id)) throw new AppError(422, "系列标识重复");
    ids.add(id);
    const name = typeof row.name === "string" ? row.name.trim() : "";
    if (!name || name.length > 100 || /[\u0000-\u001f\u007f]/.test(name))
      throw new AppError(422, "系列名称须为 1–100 个字符，不能包含控制字符");
    if (!Array.isArray(row.entryIds) || row.entryIds.length > 1000)
      throw new AppError(422, "每个系列最多收录 1000 部番剧");
    count += row.entryIds.length;
    if (count > 10000) throw new AppError(422, "所有系列合计最多收录 10000 部番剧");
    const entryIds = Array.from(row.entryIds, (item) => uuid(item).toLowerCase());
    if (new Set(entryIds).size !== entryIds.length)
      throw new AppError(422, "同一系列不能重复添加同一部番剧");
    return { id, name, entryIds };
  });
}

export function seriesProgress<
  T extends Pick<Entry, "watch_status" | "watched_episodes" | "total_episodes">,
>(members: T[]) {
  let watched = 0,
    total = 0,
    completed = 0,
    unknown = 0;
  let next: T | undefined;
  for (const entry of members) {
    watched += entry.watched_episodes;
    if (entry.total_episodes === null) unknown++;
    else total += entry.total_episodes;
    if (
      entry.watch_status === "completed" ||
      (entry.total_episodes !== null && entry.watched_episodes >= entry.total_episodes)
    )
      completed++;
    else if (!next && (entry.watch_status === "watching" || entry.watch_status === "planned"))
      next = entry;
  }
  // Total runtime is indeterminate for ongoing seasons. Use the completed-title
  // ratio in that case rather than implying the known episodes are the whole series.
  const fraction = unknown ? completed / members.length : total ? Math.min(1, watched / total) : 0;
  return { watched, total: unknown ? null : total, completed, next, fraction };
}

export function moveMember(group: SeriesGroup, id: string, by: -1 | 1): SeriesGroup {
  const at = group.entryIds.indexOf(id);
  if (at < 0 || at + by < 0 || at + by >= group.entryIds.length) return group;
  const entryIds = [...group.entryIds];
  [entryIds[at], entryIds[at + by]] = [entryIds[at + by], entryIds[at]];
  return { ...group, entryIds };
}

export function isSequel(link: RelatedAnime) {
  return /^(续作|续集|续篇|續作|續集|續篇|后传|後傳|sequel)$/i.test(link.relation);
}

function prequel(link: RelatedAnime) {
  return /^(前传|前傳|前作|前篇|prequel)$/i.test(link.relation);
}

function priority(link: RelatedAnime) {
  return isSequel(link) ? 0 : prequel(link) ? 1 : 2;
}

export function relatedAnime(raw: unknown, sourceId: number): RelatedAnime[] {
  if (!Array.isArray(raw)) throw new AppError(502, "Bangumi 关联条目格式已变化");
  const subjects = new Map<number, RelatedAnime>();
  for (const item of raw) {
    const subject = preview(item);
    if (!subject || subject.id === sourceId || item.nsfw === true) continue;
    const relation = typeof item.relation === "string" ? item.relation.trim() : "";
    const link = { ...subject, relation: relation || "关联" };
    const previous = subjects.get(subject.id);
    if (!previous || priority(link) < priority(previous)) subjects.set(subject.id, link);
  }
  return [...subjects.values()].sort((a, b) => priority(a) - priority(b));
}

// Only place new entries relative to the source. Never reorder the user's
// existing choices, even when Bangumi links suggest a different order.
export function addRelated(
  group: SeriesGroup,
  source: string,
  related: string,
  link: RelatedAnime,
): SeriesGroup {
  const entryIds = [...group.entryIds];
  const before = prequel(link);
  if (!entryIds.includes(source)) {
    const target = entryIds.indexOf(related);
    if (target < 0) entryIds.push(source);
    else entryIds.splice(target + (before ? 1 : 0), 0, source);
  }
  if (!entryIds.includes(related))
    entryIds.splice(entryIds.indexOf(source) + (before ? 0 : 1), 0, related);
  return { ...group, entryIds };
}
