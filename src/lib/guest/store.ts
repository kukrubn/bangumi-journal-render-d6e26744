import type { Database } from "../../types/database.ts";
import { AppError } from "../domain/library.ts";
import { emptyTables, type BackupTable } from "../domain/backup.ts";

type DbTables = Database["public"]["Tables"];
export type LocalTables = { [K in BackupTable]: Omit<DbTables[K]["Row"], "owner_id">[] };
export type LocalEntry = LocalTables["library_entries"][number];
export type Receipt = {
  before: Pick<LocalEntry, "watch_status" | "watched_episodes" | "last_watched_at">;
  versionAfter: number;
  advanced: boolean;
  undone: boolean;
  time: number;
};
export type GuestState = {
  profile?: import("../domain/profile.ts").Profile;
  tables: LocalTables;
  receipts: Record<string, Receipt>;
  revision: number;
};
export const guestOwner = "local-guest";
export function emptyGuest(): GuestState {
  return { tables: emptyTables() as LocalTables, receipts: {}, revision: 0 };
}
// Existing IndexedDB snapshots gain only empty history and unknown metadata.
export function upgradeGuest(state: GuestState): GuestState {
  state.tables.watch_events ??= [];
  for (const row of state.tables.user_settings) row.organizer ??= null;
  for (const row of state.tables.library_entries) row.average_duration_seconds ??= null;
  for (const row of state.tables.episode_schedule) row.duration_seconds ??= null;
  return state;
}

const storageError = () =>
  new AppError(503, "本机存储不可用或空间不足。请检查浏览器存储权限和剩余空间，再重试。");

let opening: Promise<IDBDatabase> | undefined;
function openDatabase(): Promise<IDBDatabase> {
  if (opening) return opening;
  opening = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("bangumi-journal-guest", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("shelf");
    req.onerror = () => reject(storageError());
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        opening = undefined;
      };
      db.onclose = () => {
        opening = undefined;
      };
      resolve(db);
    };
  }).catch(() => {
    opening = undefined;
    throw storageError();
  });
  return opening;
}

// Read, compare versions and write within the same transaction, including across tabs.
export async function withGuest<T>(write: boolean, fn: (state: GuestState) => T): Promise<T> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    let result: T;
    let tx: IDBTransaction;
    try {
      tx = db.transaction("shelf", write ? "readwrite" : "readonly");
    } catch {
      reject(storageError());
      return;
    }
    const table = tx.objectStore("shelf");
    const get = table.get("local");
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(storageError());
    get.onsuccess = () => {
      try {
        const state = get.result ? upgradeGuest(get.result) : emptyGuest();
        const initialRevision = state.revision;
        result = fn(state);
        if (write && state.revision !== initialRevision) table.put(state, "local");
      } catch (error) {
        reject(error);
        tx.abort();
      }
    };
  });
}
