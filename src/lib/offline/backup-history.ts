import { AppError } from "@/lib/domain/library";
import { operationId } from "@/lib/domain/operation-id";
import { ownerHeader } from "@/lib/domain/shelf-sync";
import {
  addVersion,
  changeInterval,
  dueAt,
  emptyHistory,
  inspectBackup,
  type History,
  type Interval,
} from "@/lib/domain/backup-history";
import type { ShelfEngine } from "./engine";
import { checkSession, marker, ownerHeaders } from "./session";
import { openCache, pendingFor } from "./storage";

export type BackupOwner =
  | { guest: true }
  | { guest: false; uid: string; scope: string; engine: ShelfEngine };

const channel = "journal-backup-history";
const storageError = () => new AppError(503, "无法保存或读取快照，请检查本机存储权限和剩余空间。");
const changedSession = () => new AppError(412, "当前账号已变化，请重新打开设置。");
const waitForSync = () => new AppError(409, "请先联网并完成同步，再生成快照。");

function key(owner: BackupOwner) {
  return owner.guest ? "guest" : accountKey(owner.uid, owner.scope);
}
const accountKey = (uid: string, scope: string) => "account/" + uid + "/" + scope;
function authorized(owner: BackupOwner) {
  if (owner.guest) return;
  const current = owner.engine.get().data;
  if (
    !owner.uid ||
    !owner.scope ||
    marker() !== owner.scope ||
    current?.owner.uid !== owner.uid ||
    current.scope !== owner.scope
  )
    throw changedSession();
}
export function canCapture(owner: BackupOwner) {
  if (owner.guest) return true;
  const s = owner.engine.get();
  return (
    s.source === "network" && !s.busy && !s.offline && !s.error && !s.pending.length && !s.volatile
  );
}

function notify() {
  window.dispatchEvent(new Event(channel));
  try {
    const broadcast = new BroadcastChannel(channel);
    broadcast.postMessage("changed");
    broadcast.close();
  } catch {
    /* Other tabs also refresh on focus. */
  }
}
export function onHistoryChange(refresh: () => void) {
  window.addEventListener(channel, refresh);
  window.addEventListener("focus", refresh);
  let broadcast: BroadcastChannel | undefined;
  try {
    broadcast = new BroadcastChannel(channel);
    broadcast.onmessage = refresh;
  } catch {
    /* BroadcastChannel may be unavailable. */
  }
  return () => {
    window.removeEventListener(channel, refresh);
    window.removeEventListener("focus", refresh);
    broadcast?.close();
  };
}

// One IDB record per local shelf or authenticated session. Blobs are retained
// by reference. Rotation and writes commit together, including across tabs.
async function transaction(
  id: string,
  owner?: BackupOwner,
  change?: (history: History) => History,
) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("bangumi-journal-backups", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("history");
    req.onerror = () => reject(storageError());
    req.onsuccess = () => resolve(req.result);
  }).catch(() => {
    throw storageError();
  });
  try {
    return await new Promise<History>((resolve, reject) => {
      const tx = db.transaction("history", change || !owner ? "readwrite" : "readonly");
      const store = tx.objectStore("history");
      let result = emptyHistory();
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(storageError());
      if (!owner) {
        store.delete(id);
        return;
      }
      const request = store.get(id);
      request.onsuccess = () => {
        try {
          authorized(owner);
          const current: History = request.result ?? emptyHistory();
          result = change ? change(current) : current;
          if (result !== current) {
            result = { ...result, revision: current.revision + 1 };
            store.put(result, id);
          }
        } catch (e) {
          reject(e instanceof AppError ? e : storageError());
          tx.abort();
        }
      };
    });
  } finally {
    db.close();
  }
}
export async function clearAccountBackups(uid: string, scope: string) {
  if (!uid || !scope) return;
  await transaction(accountKey(uid, scope));
  notify();
}

export async function readHistory(owner: BackupOwner) {
  const history = await transaction(key(owner), owner);
  authorized(owner);
  return history;
}
async function update(owner: BackupOwner, change: (history: History) => History) {
  const history = await transaction(key(owner), owner, change);
  notify();
  return history;
}

export async function removeVersion(owner: BackupOwner, id: string) {
  // Deleting a version never silently re-creates it on the next focus.
  await update(owner, (h) => ({ ...h, versions: h.versions.filter((v) => v.id !== id) }));
}
export async function versionFile(owner: BackupOwner, id: string) {
  const version = (await readHistory(owner)).versions.find((v) => v.id === id);
  if (!version) throw new AppError(409, "该快照已删除，请选择其他版本。");
  return version;
}

async function ensureSynced(owner: BackupOwner) {
  if (owner.guest) return;
  authorized(owner);
  if (!navigator.onLine || !canCapture(owner)) throw waitForSync();
  // Another tab may have queued a change since the last engine notification.
  const db = await openCache();
  try {
    if ((await pendingFor(db, owner.uid)).length) throw waitForSync();
  } finally {
    db.close();
  }
  authorized(owner);
}

async function exportFile(owner: BackupOwner) {
  if (owner.guest) {
    const { exportGuestFile } = await import("@/lib/guest/transport");
    return (await exportGuestFile("json")).blob;
  }
  await ensureSynced(owner);
  const headers = ownerHeaders();
  if (headers[ownerHeader] !== owner.uid || headers["X-Journal-Session"] !== owner.scope)
    throw changedSession();
  const response = await fetch("/api/backup?format=json", {
    cache: "no-store",
    redirect: "error",
    credentials: "same-origin",
    headers,
    signal: AbortSignal.timeout(60_000),
  });
  checkSession(response.status);
  if (!response.ok) throw new AppError(response.status, "云端导出暂时失败，请稍后重试。");
  return response.blob();
}

async function capture(owner: BackupOwner, manual: boolean) {
  const history = await readHistory(owner);
  const due = dueAt(history);
  if (!manual && (due === null || Date.now() < due)) return;
  try {
    const file = await exportFile(owner);
    const counts = await inspectBackup(file, owner.guest ? undefined : owner.uid);
    await ensureSynced(owner);
    const version = { id: operationId(), saved: Date.now(), file, manual, ...counts };
    await update(owner, (current) => {
      // A concurrent change, disabling or signing out invalidates the old job.
      if (current.revision !== history.revision)
        throw new AppError(409, "备份设置已变更，请重试。");
      if (!canCapture(owner)) throw waitForSync();
      return addVersion(current, version);
    });
  } catch (e) {
    const error =
      e instanceof AppError ? e : new AppError(503, "备份失败，请检查网络和本机存储后重试。");
    if (error.status !== 409 && error.status !== 412 && error.status !== 401) {
      await update(owner, (current) =>
        current.revision === history.revision
          ? { ...current, failure: { at: Date.now(), reason: error.message } }
          : current,
      ).catch(() => {});
    }
    throw error;
  }
}

export async function captureBackup(owner: BackupOwner, manual = false) {
  if (!canCapture(owner)) {
    if (manual) throw waitForSync();
    return;
  }
  if (navigator.locks) await navigator.locks.request(channel, () => capture(owner, manual));
  else await capture(owner, manual);
}

export async function configureBackups(owner: BackupOwner, interval: Interval) {
  await update(owner, (current) => changeInterval(current, interval, Date.now()));
  if (interval !== "off") await captureBackup(owner);
}
