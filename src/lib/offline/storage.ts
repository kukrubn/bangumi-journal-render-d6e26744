import {
  buckets,
  patchIds,
  type Action,
  type Delta,
  type Identity,
  type Pending,
  type Shelf,
} from "@/lib/domain/shelf-sync";
import type { WatchEvent } from "@/lib/domain/journal";
import type { Entry } from "@/lib/domain/library";

type Metadata = Omit<Shelf, "entries" | "index"> & {
  scope: string;
  owner: Identity;
  saved: number;
  tags: Shelf["index"]["tags"];
};
type Row = { entry: Entry; events: WatchEvent[] } & {
  [K in (typeof buckets)[number]]: Shelf["index"][K][string];
};
export type Snapshot = { owner: Identity; scope: string; saved: number; shelf: Shelf };
type Queued = Pending & { uid: string; order: number };
const all = ["state", "titles", "outbox"];
const read = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
const complete = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("Transaction aborted"));
  });

export async function openCache() {
  const opening = indexedDB.open("bangumi-journal-cloud", 1);
  opening.onupgradeneeded = () => {
    const db = opening.result;
    db.createObjectStore("state");
    db.createObjectStore("titles");
    // A stable sequence across tabs. The action UUID, not this local sequence,
    // is used to deduplicate retries on the server.
    const queue = db.createObjectStore("outbox", { keyPath: "order", autoIncrement: true });
    queue.createIndex("owner", "uid");
    queue.createIndex("operation", ["uid", "action.id"], { unique: true });
  };
  const db = await read(opening);
  db.onversionchange = () => db.close();
  return db;
}

export async function loadCache(db: IDBDatabase, scope: string) {
  const tx = db.transaction(all);
  const meta: Metadata | undefined = await read(tx.objectStore("state").get("current"));
  if (!meta || !scope || meta.scope !== scope) return null;
  const [rows, pending]: [Row[], Queued[]] = await Promise.all([
    read(tx.objectStore("titles").getAll()),
    read(tx.objectStore("outbox").index("owner").getAll(meta.owner.uid)),
  ]);
  const { owner, cursor, minutes, settingsVersion, saved, tags } = meta;
  const index: Shelf["index"] = {
    notes: {},
    links: {},
    assignments: {},
    episodes: {},
    tags,
    watch_events: [],
  };
  const entries: Entry[] = [];
  for (const row of rows) {
    const id = row.entry.id;
    entries.push(row.entry);
    for (const key of buckets) if (row[key]?.length) Object.assign(index[key], { [id]: row[key] });
    for (const ev of row.events) index.watch_events!.push(ev);
  }
  return {
    snapshot: { owner, scope, saved, shelf: { cursor, entries, index, minutes, settingsVersion, organizer: meta.organizer } },
    pending,
  };
}
export async function pendingFor(db: IDBDatabase, uid: string): Promise<Queued[]> {
  return read(db.transaction("outbox").objectStore("outbox").index("owner").getAll(uid));
}

export async function append(db: IDBDatabase, uid: string, action: Action) {
  const tx = db.transaction("outbox", "readwrite");
  tx.objectStore("outbox").add({ uid, action });
  await complete(tx);
}
// Keep the original IDs and sequence so replay is idempotent, including after a reload.
export async function resumePending(db: IDBDatabase, uid: string, ids: Set<string>) {
  const tx = db.transaction("outbox", "readwrite");
  const store = tx.objectStore("outbox");
  const rows: Queued[] = await read(store.index("owner").getAll(uid));
  for (const row of rows) {
    if (!ids.has(row.action.id) || !row.failure) continue;
    delete row.failure;
    store.put(row);
  }
  await complete(tx);
}

export async function resolvePending(db: IDBDatabase, uid: string, ids: Set<string>, failure?: string) {
  const tx = db.transaction("outbox", "readwrite");
  const store = tx.objectStore("outbox");
  const rows: Queued[] = await read(store.index("owner").getAll(uid));
  for (const row of rows)
    if (ids.has(row.action.id)) {
      if (failure) store.put({ ...row, failure });
      else store.delete(row.order);
    }
  await complete(tx);
}

// One transaction advances the cursor and acknowledges the outbox item with
// exactly the rows that changed. Never cache a projected (optimistic) title.
export async function commit(db: IDBDatabase, snapshot: Snapshot, delta: Delta, ack?: string) {
  const { scope, owner, saved, shelf } = snapshot;
  const tx = db.transaction(all, "readwrite");
  const state = tx.objectStore("state"),
    titles = tx.objectStore("titles"),
    queue = tx.objectStore("outbox");
  const current: Metadata | undefined = await read(state.get("current"));
  const uid = owner.uid;
  if (
    delta.kind !== "full" &&
    (!current ||
      scope !== current.scope ||
      current.owner.uid !== uid ||
      Number(current.cursor) > Number(shelf.cursor))
  )
    return false;
  const { cursor, minutes, settingsVersion, index } = shelf;
  const meta: Metadata = { owner, scope, cursor, minutes, settingsVersion, saved, tags: index.tags, organizer: shelf.organizer };
  state.put(meta, "current");
  if (delta.kind !== "same") {
    const ids = delta.kind === "full" ? null : patchIds(delta.patch);
    if (!ids) titles.clear();
    else if (delta.kind === "delta") for (const id of delta.patch.removed ?? []) titles.delete(id);
    const events = new Map<string, WatchEvent[]>();
    for (const ev of index.watch_events ?? []) {
      if (ids && !ids.has(ev.entry_id)) continue;
      let list = events.get(ev.entry_id);
      if (!list) {
        list = [];
        events.set(ev.entry_id, list);
      }
      list.push(ev);
    }
    for (const entry of shelf.entries) {
      const id = entry.id;
      if (ids && !ids.has(id)) continue;
      const row: Row = {
        entry,
        notes: index.notes[id] ?? [],
        links: index.links[id] ?? [],
        assignments: index.assignments[id] ?? [],
        episodes: index.episodes[id] ?? [],
        events: events.get(id) ?? [],
      };
      titles.put(row, id);
    }
  }
  if (ack) {
    const key = queue.index("operation").getKey([uid, ack]);
    key.onsuccess = () => {
      if (key.result !== undefined) queue.delete(key.result);
    };
  }
  await complete(tx);
  return true;
}

export async function clearSnapshot(db: IDBDatabase, scope: string, dropQueueFor?: string) {
  const tx = db.transaction(all, "readwrite");
  const state = tx.objectStore("state");
  const meta: Metadata | undefined = await read(state.get("current"));
  if (meta?.scope === scope) {
    state.clear();
    tx.objectStore("titles").clear();
  }
  if (dropQueueFor) {
    const queue = tx.objectStore("outbox");
    const keys = await read(queue.index("owner").getAllKeys(dropQueueFor));
    for (const key of keys) queue.delete(key);
  }
  await complete(tx);
}
