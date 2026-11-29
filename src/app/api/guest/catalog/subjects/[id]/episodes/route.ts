import { parseSubjectId } from "@/lib/domain/bangumi";
import { jsonApi, type EntryRoute } from "@/lib/server/api";
import { calendarWeekday, mainEpisodes } from "@/lib/server/bangumi";

export function GET(req: Request, ctx: EntryRoute) {
  return jsonApi(req, async () => {
    const id = parseSubjectId((await ctx.params).id);
    const episodes = await mainEpisodes(null, id);
    return { episodes, day: await calendarWeekday(null, id) };
  });
}
