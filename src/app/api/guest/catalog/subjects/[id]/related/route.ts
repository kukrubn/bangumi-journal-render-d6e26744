import { parseSubjectId } from "@/lib/domain/bangumi";
import { jsonApi, type EntryRoute } from "@/lib/server/api";
import { relatedSubjects } from "@/lib/server/series";

export function GET(req: Request, ctx: EntryRoute) {
  return jsonApi(req, async () => ({
    subjects: await relatedSubjects(parseSubjectId((await ctx.params).id)),
  }));
}
