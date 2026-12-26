import { body, ownerApi, type EntryRoute } from "@/lib/server/api";
import { uuid, AppError } from "@/lib/domain/library";
import { historyResult, watchRange } from "@/lib/domain/history";
import { entryById } from "@/lib/server/library";
import { databaseError } from "@/lib/supabase/server";

export function POST(req: Request, ctx: EntryRoute) {
  return ownerApi(req, async (a) => {
    const id = uuid((await ctx.params).id);
    const p = watchRange(await body(req));
    const { data, error } = await a.db
      .rpc("save_watch_range", {
        p_entry_id: id,
        p_version: p.version,
        p_first: p.first,
        p_last: p.last,
        p_day: p.day,
        p_mode: p.mode,
        p_event_id: p.eventId,
      })
      .single();
    if (error?.code === "PJ409") throw new AppError(409, "记录已在其他设备变化，请刷新后重试");
    if (error?.code === "22023") throw new AppError(422, "集数超出当前进度或总集数");
    if (error) databaseError(error);
    return historyResult(await entryById(a, id), p.mode, data.affected, data.version_after);
  });
}
