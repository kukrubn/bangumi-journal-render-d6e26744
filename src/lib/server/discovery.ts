import "server-only";
import { parseSubjectId } from "@/lib/domain/bangumi";
import {
  discoveryDetail,
  pageSize,
  seasonPage,
  seasonQuery,
  type SeasonPage,
} from "@/lib/domain/discovery";
import { upstream } from "./bangumi";

// A full page of raw infoboxes is large. Keep only the public card fields in memory,
// and share simultaneous requests for the same month and offset.
const pages = new Map<string, { expires: number; result: Promise<SeasonPage> }>();

export async function discover(params: URLSearchParams) {
  if (params.has("id")) {
    const id = parseSubjectId(params.get("id"));
    return discoveryDetail(await upstream(null, "/v0/subjects/" + id, 6 * 3600000), id);
  }
  const query = seasonQuery(params);
  const path =
    "/v0/subjects?type=2&year=" +
    query.year +
    "&month=" +
    query.month +
    "&limit=" +
    pageSize +
    "&offset=" +
    query.offset +
    "&sort=date";
  const hit = pages.get(path);
  if (hit && hit.expires > Date.now()) return hit.result;
  const result = upstream(null, path, 0).then((raw) => seasonPage(raw, query));
  if (pages.size >= 32) pages.delete(pages.keys().next().value!);
  pages.set(path, { expires: Date.now() + 15 * 60000, result });
  try {
    return await result;
  } catch (error) {
    if (pages.get(path)?.result === result) pages.delete(path);
    throw error;
  }
}
