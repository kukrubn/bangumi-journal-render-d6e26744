import { preview, type SubjectPreview } from "./bangumi.ts";
import { AppError, integer, shanghaiDay } from "./library.ts";

export type DiscoveryItem = SubjectPreview & {
  score: number | null;
  votes: number;
  popularity: number;
  episodes: number | null;
  studios: string[];
  genres: string[];
};
export type DiscoveryDetail = DiscoveryItem & { summary: string; directors: string[] };
export type SeasonQuery = { year: number; quarter: number; month: number; offset: number };
export type SeasonPage = { data: DiscoveryItem[]; next: SeasonQuery | null; cachedAt?: number };
export const firstYear = 1900;
export const pageSize = 40;
export const smallPageSize = 20;
const maxOffset = 1000 - smallPageSize;

export function seasonQuery(params: URLSearchParams, today = shanghaiDay()): SeasonQuery {
  const year = integer(params.get("year"), firstYear, Number(today.slice(0, 4)) + 1, "年份");
  const quarter = integer(params.get("quarter"), 1, 4, "季度");
  if (!year || !quarter) throw new AppError(422, "请选择年份与季度");
  const first = (quarter - 1) * 3 + 1;
  const month = integer(params.get("month"), first, first + 2, "月份") ?? first;
  const offset = integer(params.get("offset"), 0, maxOffset, "分页位置") ?? 0;
  if (offset % smallPageSize) throw new AppError(422, "分页位置无效");
  return { year, quarter, month, offset };
}

const object = (raw: unknown): Record<string, unknown> =>
  raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
const count = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : 0;

function names(info: unknown[], keys: string[]) {
  const items = info.flatMap((field) => {
    const { key, value } = object(field);
    if (typeof key !== "string" || !keys.includes(key.trim())) return [];
    return (Array.isArray(value) ? value : [value]).flatMap((item) => {
      const name = typeof item === "string" ? item : object(item).v;
      return typeof name === "string" ? name.split(/[、,，／]/).map((n) => n.trim()) : [];
    });
  });
  return [...new Set(items.filter(Boolean))].slice(0, 16);
}

function item(raw: unknown): DiscoveryItem | null {
  const source = object(raw);
  const p = preview(source);
  if (!p || source.nsfw === true) return null;
  const { score, total } = object(source.rating);
  const collection = object(source.collection);
  const genres = Array.isArray(source.meta_tags)
    ? source.meta_tags.filter((s): s is string => typeof s === "string" && !!s.trim())
    : [];
  return {
    ...p,
    score: typeof score === "number" && score > 0 && score <= 10 ? score : null,
    votes: count(total),
    popularity: ["wish", "collect", "doing", "on_hold", "dropped"].reduce(
      (sum, key) => sum + count(collection[key]),
      0,
    ),
    episodes: count(source.eps) || null,
    studios: names(Array.isArray(source.infobox) ? source.infobox : [], [
      "动画制作",
      "動畫製作",
      "アニメーション制作",
      "动画製作",
    ]),
    genres: [
      ...new Set([p.platform, ...genres.map((s) => s.trim())].filter((s): s is string => !!s)),
    ],
  };
}

export function discoveryDetail(raw: unknown, id: number): DiscoveryDetail {
  const result = item(raw);
  if (!result) throw new AppError(404, "未找到可查看的动画条目");
  if (result.id !== id) throw new AppError(502, "Bangumi 返回了不同的条目 ID");
  const { summary, infobox } = object(raw);
  return {
    ...result,
    summary: typeof summary === "string" ? summary.trim().slice(0, 8000) : "",
    directors: names(Array.isArray(infobox) ? infobox : [], ["导演", "導演", "監督"]),
  };
}

export function seasonPage(raw: unknown, query: SeasonQuery, requested = pageSize): SeasonPage {
  const { data, total, offset, limit = requested } = object(raw);
  if (
    !Array.isArray(data) ||
    (offset != null && offset !== query.offset) ||
    (limit !== pageSize && limit !== smallPageSize) ||
    limit > requested ||
    data.length > limit ||
    (total != null && (typeof total !== "number" || !Number.isSafeInteger(total) || total < 0)) ||
    (data.length > 0 && !data.some(preview))
  )
    throw new AppError(502, "Bangumi 新番目录格式已变化");
  // An empty/truncated response with more rows advertised is a failed page.
  // Never advance to the next month and silently skip the missing shows.
  const nextOffset = query.offset + data.length;
  if (
    typeof total === "number" &&
    ((nextOffset < total && data.length < limit) || (data.length && nextOffset > total))
  )
    throw new AppError(502, "Bangumi 新番目录分页不完整");
  const prefix = query.year + "-" + String(query.month).padStart(2, "0") + "-";
  const rows = data.map(item).filter((s): s is DiscoveryItem => !!s?.date?.startsWith(prefix));
  // Advance by raw rows, even when private, malformed or non-animation items are skipped.
  const more = data.length === limit && (total == null || nextOffset < count(total));
  if (more && nextOffset > maxOffset) throw new AppError(502, "本月条目超出目录分页范围");
  const next = more
    ? { ...query, offset: nextOffset }
    : query.month < query.quarter * 3
      ? { ...query, month: query.month + 1, offset: 0 }
      : null;
  return { data: rows, next };
}

export const discoverySorts = { heat: "热度优先", score: "评分优先", date: "开播日期" };
export type DiscoverySort = keyof typeof discoverySorts;
export function selectSeason(
  items: DiscoveryItem[],
  sort: DiscoverySort,
  genre: string,
  studio: string,
) {
  return items
    .filter((s) => (!genre || s.genres.includes(genre)) && (!studio || s.studios.includes(studio)))
    .sort((a, b) => {
      const order =
        sort === "score"
          ? (b.score ?? 0) - (a.score ?? 0) || b.votes - a.votes
          : sort === "date"
            ? (a.date ?? "").localeCompare(b.date ?? "")
            : 0;
      return order || b.popularity - a.popularity || a.id - b.id;
    });
}
