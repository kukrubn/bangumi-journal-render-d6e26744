import "server-only";
import { AppError } from "@/lib/domain/library";
import type { BookAction } from "@/lib/domain/reading";
import { updateReading } from "@/lib/domain/organizer";
import { databaseError, type Owner } from "@/lib/supabase/server";

// Serialize changes with the settings version trigger. Rebase concurrent edits
// to unrelated titles only. A revision mismatch on the same book stays visible.
export async function saveReading({ db, uid }: Owner, action: BookAction) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const table = db.from("user_settings");
    const result = await table.select("organizer,version").eq("owner_id", uid).maybeSingle();
    if (result.error) databaseError(result.error);
    const row = result.data;
    const organizer = updateReading(row?.organizer, action);
    if (organizer === row?.organizer) return;
    const write = row
      ? table.update({ organizer }).eq("owner_id", uid).eq("version", row.version)
      : table.insert({ owner_id: uid, organizer });
    const { data, error } = await write.select("minutes_per_episode,version").maybeSingle();
    if (error && error.code !== "23505") databaseError(error);
    if (data) return;
  }
  throw new AppError(409, "书架已变化，请重新同步后再试");
}
