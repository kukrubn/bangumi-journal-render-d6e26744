import "server-only";
import { AppError } from "@/lib/domain/library";
import {
  legacyBookConflict,
  mayDropLegacyCover,
  parseBook,
  type BookAction,
} from "@/lib/domain/reading";
import { databaseError, type Owner } from "@/lib/supabase/server";
import type { Json } from "@/types/database";

export async function saveReading({ db }: Owner, action: BookAction) {
  // Old offline queues may omit custom covers, provenance or per-volume data.
  // The RPC checks this same revision atomically. Let it handle duplicate deliveries.
  if (
    mayDropLegacyCover(action) ||
    (!action.studioAware && action.expected && action.book && !action.noteChange)
  ) {
    const current = await db.rpc("reading_book", { p_id: action.entryId });
    if (current.error) databaseError(current.error);
    const row = current.data;
    if (
      row &&
      typeof row === "object" &&
      !Array.isArray(row) &&
      typeof row.revision === "string" &&
      row.revision.toLowerCase() === action.expected?.toLowerCase()
    ) {
      const conflict = legacyBookConflict(action, parseBook(row));
      if (conflict) throw new AppError(409, conflict);
    }
  }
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
