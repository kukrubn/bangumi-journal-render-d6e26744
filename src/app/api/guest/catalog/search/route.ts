import { AppError, integer, optionalText } from "@/lib/domain/library";
import { jsonApi } from "@/lib/server/api";
import { searchSubjects } from "@/lib/server/bangumi";

export function GET(req: Request) {
  return jsonApi(req, async () => {
    const params = new URL(req.url).searchParams;
    const keyword = optionalText(params.get("q"));
    if (!keyword || keyword.length > 160) throw new AppError(422, "搜索词须为 1–160 个字符");
    return searchSubjects(
      null,
      keyword,
      integer(params.get("offset"), 0, 2147483647, "分页位置") ?? 0,
    );
  });
}
