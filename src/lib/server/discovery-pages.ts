import {
  pageSize,
  smallPageSize,
  seasonPage,
  type SeasonPage,
  type SeasonQuery,
} from "../domain/discovery.ts";
import { AppError } from "../domain/library.ts";

const freshFor = 15 * 60_000;
const staleFor = 24 * 60 * 60_000;

// Store only validated public card fields, never full infoboxes or failed requests.
export function seasonLoader(read: (path: string) => Promise<unknown>, now = Date.now) {
  const pages = new Map<string, { saved: number; page: SeasonPage }>();
  const pending = new Map<string, Promise<SeasonPage>>();

  return async (query: SeasonQuery): Promise<SeasonPage> => {
    const { year, month, offset } = query;
    const key = year + "/" + month + "/" + offset;
    const hit = pages.get(key);
    if (hit && now() - hit.saved < freshFor) return hit.page;
    const running = pending.get(key);
    if (running) return running;

    async function load(limit: number) {
      const path =
        "/v0/subjects?type=2&year=" +
        year +
        "&month=" +
        month +
        "&limit=" +
        limit +
        "&offset=" +
        offset +
        "&sort=date";
      const page = seasonPage(await read(path), query, limit);
      if (!pages.has(key) && pages.size >= 64) pages.delete(pages.keys().next().value!);
      pages.set(key, { saved: now(), page });
      return page;
    }

    const result = load(pageSize).catch((error: unknown) => {
      if (!(error instanceof AppError) || error.status !== 502) throw error;
      if (hit?.page.data.length && now() - hit.saved < staleFor)
        return { ...hit.page, cachedAt: hit.saved };
      // Keep the upstream sort order and offset. Other lists (e.g. ranked
      // subjects) omit shows, so their offsets cannot be mixed with this list.
      return load(smallPageSize);
    });
    pending.set(key, result);
    try {
      return await result;
    } finally {
      pending.delete(key);
    }
  };
}
