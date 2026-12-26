import "server-only";
import { parseSubjectId } from "@/lib/domain/bangumi";
import { discoveryDetail, seasonQuery, smallPageSize } from "@/lib/domain/discovery";
import { upstream } from "./bangumi";
import { seasonLoader } from "./discovery-pages";

const loadPage = seasonLoader((path) =>
  upstream(null, path, 0, undefined, {
    attempts: 1,
    timeoutMs: path.includes("&limit=" + smallPageSize + "&") ? 7000 : 4500,
  }),
);

export async function discover(params: URLSearchParams) {
  if (params.has("id")) {
    const id = parseSubjectId(params.get("id"));
    return discoveryDetail(await upstream(null, "/v0/subjects/" + id, 6 * 3600000), id);
  }
  return loadPage(seasonQuery(params));
}
