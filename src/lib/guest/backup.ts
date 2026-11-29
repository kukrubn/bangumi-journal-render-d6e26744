import { AppError } from "../domain/library.ts";
import {
  backupTables,
  planRestore,
  type BackupRow,
  type BackupTable,
  type Tables,
} from "../domain/backup.ts";
import type { GuestState } from "./store.ts";

function key(table: BackupTable, row: BackupRow) {
  if (table === "user_settings") return "settings";
  if (table === "entry_tags") return row.entry_id + "/" + row.tag_id;
  return String(row.id);
}
export function restore(state: GuestState, input: Record<string, unknown>) {
  if (input.action !== "preview" && input.action !== "apply")
    throw new AppError(400, "恢复操作无效");
  if (
    input.selected !== undefined &&
    (!Array.isArray(input.selected) || !input.selected.every((v) => typeof v === "string"))
  ) {
    throw new AppError(422, "冲突选择无效");
  }
  const revision = String(state.revision);
  if (input.action === "apply" && input.revision !== revision)
    throw new AppError(409, "片单自预览后已发生变化，请重新预览");
  const selected = new Set<string>(input.selected as string[] | undefined);
  const tables: Tables = state.tables;
  const { preview, changes } = planRestore(input.file, tables, selected);
  if (input.action === "preview") return { preview, revision };
  if (preview.invalid.length) throw new AppError(422, preview.invalid[0]);
  const conflicts = new Set(preview.conflicts.map((c) => c.key));
  if ([...selected].some((k) => !conflicts.has(k)))
    throw new AppError(409, "冲突记录已变化，请重新预览");
  let written = 0;
  const now = new Date().toISOString();
  for (const table of backupTables) {
    const rows = tables[table];
    const positions = new Map(rows.map((r, i) => [key(table, r), i]));
    for (const row of changes[table]) {
      const pos = positions.get(key(table, row));
      if (pos === undefined) rows.push(row);
      else if (table === "watch_events") rows[pos] = row;
      else
        rows[pos] = {
          ...row,
          created_at: rows[pos].created_at,
          updated_at: now,
          version: Number(rows[pos].version) + 1,
        };
      written++;
    }
  }
  if (written) state.revision++;
  return { written, kept: preview.conflicts.length - selected.size, unchanged: preview.unchanged };
}
