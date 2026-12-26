import { AppError } from "./library.ts";
import { bangumiBook } from "./book-catalog.ts";

type Request = (path: string, ttl: number, payload?: object) => Promise<unknown>;
type Page = { data: unknown[]; nextOffset: number | null; fallback: boolean };
type Row = Record<string, unknown>;
const row = (v: unknown): Row =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {};
const ttl = 300_000;

function legacyCover(images: unknown) {
  const sources = row(images);
  for (const size of ["common", "large", "medium", "small", "grid"]) {
    const url = sources[size];
    if (
      typeof url === "string" &&
      /^https?:\/\/(?:lain\.)?bgm\.tv\/(?:r\/\d+\/)?pic\/cover\/[a-z]\/[\w/-]+\.(?:jpg|jpeg|png|webp)(?:\?v=\d+)?$/i.test(
        url,
      )
    )
      return url.replace(/^http:/i, "https:");
  }
  return null;
}

export async function resilientSearch(
  request: Request,
  type: 1 | 2,
  keyword: string,
  offset: number,
  limit: number,
): Promise<Page> {
  try {
    const path = "/v0/search/subjects?limit=" + limit + "&offset=" + offset;
    const result = row(
      await request(path, ttl, {
        keyword,
        sort: "match",
        filter: { type: [type], ...(type === 1 ? { nsfw: false } : {}) },
      }),
    );
    if (!Array.isArray(result.data)) throw new AppError(502, "Bangumi 搜索结果格式已变化");
    const next = offset + limit;
    return {
      data: result.data,
      nextOffset:
        result.data.length >= limit && (typeof result.total !== "number" || next < result.total)
          ? next
          : null,
      fallback: false,
    };
  } catch (error) {
    // Only a transient failure of the modern endpoint qualifies. Do not retry
    // rejected requests or turn a dot segment into a different endpoint.
    if (
      !(error instanceof AppError) ||
      error.status !== 502 ||
      error.retryAfter !== undefined ||
      !keyword ||
      keyword === "." ||
      keyword === ".." ||
      /[\ud800-\udfff]/u.test(keyword)
    )
      throw error;
  }

  // Use ten or fewer slots: old search may return fewer rows than requested.
  const size = Math.min(limit, 10);
  const path =
    "/search/subject/" +
    encodeURIComponent(keyword) +
    "?type=" +
    type +
    "&responseGroup=small&start=" +
    offset +
    "&max_results=" +
    size;
  const result = row(await request(path, ttl));
  const list = result.list ?? (result.results === 0 ? [] : undefined);
  if (!Array.isArray(list)) throw new AppError(502, "Bangumi 暂时无法返回搜索结果");
  const data: unknown[] = [];
  const seen = new Set<number>();
  let partialFailure: AppError | undefined;
  for (const item of list.slice(0, size)) {
    const v = row(item);
    const id = v.id;
    if (
      v.type !== type ||
      v.nsfw === true ||
      typeof id !== "number" ||
      !Number.isInteger(id) ||
      id < 1 ||
      id > 2147483647 ||
      seen.has(id)
    )
      continue;
    seen.add(id);
    if (type === 2) {
      data.push({
        id,
        type,
        name: v.name,
        name_cn: v.name_cn,
        date: v.air_date,
        images: { common: legacyCover(v.images) },
      });
    } else {
      // Legacy book cards omit the format and content flags. Only show a
      // limited preview of verified titles. Never fetch the result's own URL.
      try {
        const detail = row(await request("/v0/subjects/" + id, 6 * 3600000));
        if (detail.id === id && (bangumiBook(detail, "novel") || bangumiBook(detail, "manga")))
          data.push(detail);
      } catch (error) {
        if (!(error instanceof AppError) || ![404, 502].includes(error.status) || error.retryAfter)
          throw error;
        if (error.status === 502) partialFailure = error;
      }
      if (seen.size === 3) break;
    }
  }
  if (partialFailure && !data.length) throw partialFailure;
  const next = offset + size;
  const more = typeof result.results === "number" ? next < result.results : list.length >= size;
  return { data, nextOffset: type === 2 && list.length > 0 && more ? next : null, fallback: true };
}
