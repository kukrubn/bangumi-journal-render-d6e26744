import { AppError, version } from "@/lib/domain/library";
import { parseOrganizer } from "@/lib/domain/organizer";
import { ownerApi, body, checkOwnerHeader } from "@/lib/server/api";
import { databaseError } from "@/lib/supabase/server";

export function PATCH(req: Request) {
  return ownerApi(req, async (actor) => {
    checkOwnerHeader(req, actor.uid, true);
    const input = await body(req);
    const organizer = parseOrganizer(input.organizer);
    const table = actor.db.from("user_settings");
    // Series/reminder edits from older clients must not replace reading records.
    const previous = await table
      .select("organizer,version")
      .eq("owner_id", actor.uid)
      .maybeSingle();
    if (previous.error) databaseError(previous.error);
    const expected = input.version === null ? null : version(input.version);
    if ((previous.data?.version ?? null) !== expected)
      throw new AppError(409, "另一端已修改设置，请核对最新内容后再保存");
    delete organizer.books;
    if (previous.data?.organizer?.books) organizer.books = previous.data.organizer.books;
    const merged = parseOrganizer(organizer);
    const write =
      expected === null
        ? table.insert({ owner_id: actor.uid, organizer: merged })
        : table.update({ organizer: merged }).eq("owner_id", actor.uid).eq("version", expected);
    const { data, error } = await write.select("minutes_per_episode,version").maybeSingle();
    if (error && error.code !== "23505") databaseError(error);
    if (!data) throw new AppError(409, "另一端已修改设置，请核对最新内容后再保存");
    return { settingsVersion: data.version, minutes: data.minutes_per_episode, organizer: merged };
  });
}
