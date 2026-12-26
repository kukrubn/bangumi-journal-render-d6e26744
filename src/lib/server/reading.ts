import "server-only";
import { AppError } from "@/lib/domain/library";
import type { BookAction } from "@/lib/domain/reading";
import { databaseError, type Owner } from "@/lib/supabase/server";
import type { Json } from "@/types/database";

export async function saveReading({ db }: Owner, action: BookAction) {
  const { error } = await db.rpc("write_reading_action", { p_action: action as Json });
  if (error?.code === "PJ409")
    throw new AppError(
      409,
      action.noteChange
        ? "这条笔记已在另一端修改，请核对"
        : "这本书已在另一端修改，请核对后重新记录",
    );
  if (error?.code === "23505") throw new AppError(409, "这部作品已在书架中");
  if (error) databaseError(error);
}
