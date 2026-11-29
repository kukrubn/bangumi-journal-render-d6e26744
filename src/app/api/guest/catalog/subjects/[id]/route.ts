import { parseSubjectId } from "@/lib/domain/bangumi";
import { jsonApi, type EntryRoute } from "@/lib/server/api";
import { getSubject } from "@/lib/server/bangumi";

export function GET(req: Request, ctx: EntryRoute) {
  return jsonApi(req, async () => ({
    subject: await getSubject(null, parseSubjectId((await ctx.params).id)),
  }));
}
