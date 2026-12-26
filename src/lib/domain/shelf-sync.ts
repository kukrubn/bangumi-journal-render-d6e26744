import { parseBook, parseNoteChange, type Book, type BookAction } from "./reading.ts";
import { emptyOrganizer, updateReading } from "./organizer.ts";
import {
  AppError,
  integer,
  optionalText,
  record,
  shanghaiDay,
  uuid,
  version,
  type Entry,
} from "./library.ts";
import { watchRange } from "./history.ts";
import type { JournalIndex, Note, WatchEvent } from "./journal.ts";
import type { Profile } from "./profile.ts";
import type { Preferences } from "./organizer.ts";

export type Identity = {
  uid: string;
  email: string;
  siteAccount: boolean;
  admin: boolean;
  profile?: Profile;
};
export type Shelf = Preferences & {
  cursor: string;
  entries: Entry[];
  index: JournalIndex;
};
export type Patch = Partial<
  Pick<JournalIndex, "notes" | "links" | "assignments" | "episodes" | "tags">
> & {
  entries?: Entry[];
  removed?: string[];
  books?: Record<string, Book | null>;
  events?: Record<string, WatchEvent[]>;
};
export type Delta =
  | { kind: "same"; cursor: string }
  | ({ kind: "full" } & Shelf)
  | ({ kind: "delta"; patch: Patch } & Pick<
      Shelf,
      "cursor" | "minutes" | "settingsVersion" | "organizer"
    >);

type Envelope = { id: string; entryId: string; at: string };
type NoteFields = Pick<Note, "body" | "episode_number" | "position_seconds">;
export type ProgressSnapshot = Pick<Entry, "watch_status" | "watched_episodes" | "last_watched_at">;
export type Action =
  | BookAction
  | (Envelope &
      (
        | { kind: "progress"; version: number }
        | { kind: "undo"; version: number; requestId: string; before?: ProgressSnapshot }
        | {
            kind: "history";
            first: number;
            last: number;
            mode: "advance" | "history" | "correct";
            eventId: string | null;
            day: string;
            version: number;
          }
        | { kind: "complete"; version: number; rating: number | null }
        | ({
            kind: "note";
            method: "POST" | "PATCH" | "DELETE";
            noteId: string;
            version: number | null;
          } & NoteFields)
      ));
export type Pending = { action: Action; failure?: string };
export type Reply = { owner: Identity; delta: Delta; scope: string; ack?: string };
export const scopeCookie = "journal_shelf";
export const ownerHeader = "X-Journal-Owner";

export function cursorNumber(value: unknown) {
  if (value == null) return null;
  if (
    typeof value !== "string" ||
    !/^(0|[1-9]\d{0,15})$/.test(value) ||
    !Number.isSafeInteger(Number(value))
  )
    throw new AppError(400, "同步版本无效，请重新读取片单");
  return Number(value);
}

// Construct a new value on the server. In particular, a client-supplied undo
// snapshot or account identifier must never influence a database mutation.
export function cleanAction(input: unknown, now = Date.now()): Action {
  const p = record(input);
  const at = typeof p.at === "string" ? Date.parse(p.at) : NaN;
  if (!Number.isFinite(at) || at < Date.UTC(1900, 0, 1) || at > now + 600_000)
    throw new AppError(422, "请检查设备日期与时间");
  const envelope = { id: uuid(p.id), entryId: uuid(p.entryId), at: new Date(at).toISOString() };
  switch (p.kind) {
    case "reading": {
      const book = p.book === null ? null : parseBook(p.book);
      const expected = p.expected === null ? null : uuid(p.expected);
      if (
        (!expected && !book) ||
        (book &&
          (book.id !== envelope.entryId ||
            book.revision !== envelope.id ||
            book.updatedAt !== envelope.at))
      )
        throw new AppError(422, "书籍版本不正确");
      const noteChange = p.noteChange === undefined ? undefined : parseNoteChange(p.noteChange);
      if (noteChange && !expected) throw new AppError(422, "笔记缺少原书版本");
      return {
        ...envelope,
        kind: p.kind,
        book,
        expected,
        ...(noteChange
          ? { noteChange }
          : p.coverAware === true
            ? { coverAware: true as const }
            : {}),
        ...(!noteChange && p.studioAware === true ? { studioAware: true as const } : {}),
      };
    }
    case "progress":
      return { ...envelope, kind: p.kind, version: version(p.version) };
    case "undo":
      return {
        ...envelope,
        kind: p.kind,
        version: version(p.version),
        requestId: uuid(p.requestId),
      };
    case "history": {
      const range = watchRange(p, shanghaiDay(new Date(now)));
      return {
        ...envelope,
        kind: p.kind,
        ...range,
        mode: range.mode as "advance" | "history" | "correct",
      };
    }
    case "complete":
      return {
        ...envelope,
        kind: p.kind,
        version: version(p.version),
        rating: integer(p.rating, 1, 10, "评分"),
      };
    case "note": {
      if (p.method !== "POST" && p.method !== "PATCH" && p.method !== "DELETE")
        throw new AppError(422, "笔记操作无效");
      const base = {
        ...envelope,
        kind: "note" as const,
        version: p.method === "POST" ? null : version(p.version),
        noteId: uuid(p.noteId),
      };
      if (p.method === "DELETE")
        return {
          ...base,
          method: p.method,
          body: null,
          episode_number: null,
          position_seconds: null,
        };
      const body = optionalText(p.body),
        episode_number = integer(p.episode_number, 1, 2147483647, "集数"),
        position_seconds = integer(p.position_seconds, 0, 2147483647, "时间点");
      if (!episode_number && (position_seconds !== null || !body))
        throw new AppError(422, "请填写笔记或书签集数");
      return { ...base, method: p.method, body, episode_number, position_seconds };
    }
    default:
      throw new AppError(422, "不支持此同步操作");
  }
}

export const buckets = ["notes", "links", "assignments", "episodes"] as const;
export function patchIds(p: Patch) {
  const ids = new Set([...(p.removed ?? []), ...(p.entries ?? []).map((e) => e.id)]);
  for (const key of [...buckets, "events"] as const)
    for (const id of Object.keys(p[key] ?? {})) ids.add(id);
  return ids;
}
export function mergeShelf(base: Shelf | null, delta: Delta): Shelf {
  if (delta.kind === "full") {
    const { cursor, entries, index, minutes, settingsVersion } = delta;
    const shelf: Shelf = { cursor, entries, index, minutes, settingsVersion };
    if (delta.organizer !== undefined) shelf.organizer = delta.organizer;
    return shelf;
  }
  if (!base) throw new AppError(409, "本机缺少完整片单，请重新同步");
  if (delta.kind === "same") return base;
  const { patch: p, cursor, minutes, settingsVersion } = delta;
  const removed = new Set(p.removed);
  let entries = base.entries;
  if (p.entries || removed.size) {
    const changed = new Map(p.entries?.map((e) => [e.id, e]));
    entries = [];
    for (const old of base.entries) {
      if (!removed.has(old.id)) entries.push(changed.get(old.id) ?? old);
      changed.delete(old.id);
    }
    entries.push(...changed.values());
  }
  const index = { ...base.index };
  for (const key of buckets) {
    if (!p[key] && !removed.size) continue;
    const next: Record<string, unknown[]> = { ...base.index[key], ...p[key] };
    for (const id of removed) delete next[id];
    for (const id of Object.keys(p[key] ?? {})) if (!next[id]?.length) delete next[id];
    Object.assign(index, { [key]: next });
  }
  if (p.events || removed.size) {
    const replace = p.events ?? {};
    index.watch_events = (base.index.watch_events ?? []).filter(
      (e) => !removed.has(e.entry_id) && !Object.hasOwn(replace, e.entry_id),
    );
    for (const [id, rows] of Object.entries(replace))
      if (!removed.has(id)) index.watch_events.push(...rows);
  }
  if (p.tags) index.tags = p.tags;
  let organizer = delta.organizer === undefined ? base.organizer : delta.organizer;
  // Settings and books travel independently. Preserve books across a preferences-only delta.
  if (
    p.books ||
    (delta.organizer !== undefined && !delta.organizer?.books && base.organizer?.books)
  ) {
    const books = new Map((organizer?.books ?? base.organizer?.books ?? []).map((b) => [b.id, b]));
    for (const [id, b] of Object.entries(p.books ?? {})) {
      if (b) books.set(id, b);
      else books.delete(id);
    }
    organizer = {
      ...(organizer ?? emptyOrganizer()),
      books: [...books.values()].sort(
        (a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id),
      ),
    };
  }
  return { cursor, entries, index, minutes, settingsVersion, organizer };
}

export const finished = (row: Entry) =>
  row.total_episodes !== null &&
  row.watched_episodes === row.total_episodes &&
  row.watch_status !== "completed";
export function predict(shelf: Shelf, a: Action) {
  if (a.kind === "reading") throw new AppError(422, "请使用书架操作");
  const entry = shelf.entries.find((e) => e.id === a.entryId);
  if (!entry) throw new AppError(404, "番剧已移出片单");
  const stale = () => new AppError(409, "另一端已经修改记录，请核对云端进度");
  if (a.kind !== "note" && a.version !== entry.version) throw stale();
  const id = entry.id,
    row = { ...entry, version: entry.version + 1, updated_at: a.at };
  let patch: Patch = { entries: [row] },
    affected = 1;
  const events = () => (shelf.index.watch_events ?? []).filter((e) => e.entry_id === id);
  const advance = (last: number, at: string) => {
    if (last > (entry.total_episodes ?? 2147483647)) throw new AppError(422, "不能超过总集数");
    row.watched_episodes = last;
    if (row.watch_status === "planned") row.watch_status = "watching";
    row.last_watched_at = at;
  };
  switch (a.kind) {
    case "progress":
      advance(entry.watched_episodes + 1, a.at);
      patch.events = {
        [id]: [
          ...events(),
          { id: a.id, entry_id: id, episode_number: row.watched_episodes, watched_at: a.at },
        ],
      };
      break;
    case "undo":
      if (!a.before || !events().some((e) => e.id === a.requestId)) throw stale();
      row.watch_status = a.before.watch_status;
      row.watched_episodes = a.before.watched_episodes;
      row.last_watched_at = a.before.last_watched_at;
      patch.events = { [id]: events().filter((e) => e.id !== a.requestId) };
      break;
    case "history": {
      const old = events();
      const moment =
        a.day === shanghaiDay(new Date(a.at))
          ? a.at
          : new Date(a.day + "T12:00:00+08:00").toISOString();
      affected = 0;
      if (a.mode === "correct") {
        const i = old.findIndex((e) => e.id === a.eventId && e.episode_number === a.first);
        if (i < 0) throw stale();
        const prev = old[i].watched_at;
        if (shanghaiDay(new Date(prev)) !== a.day) {
          old[i] = { ...old[i], watched_at: moment };
          affected = 1;
          if (prev === entry.last_watched_at)
            row.last_watched_at = old.reduce(
              (latest, e) =>
                Date.parse(e.watched_at) > Date.parse(latest) ? e.watched_at : latest,
              moment,
            );
        }
      } else {
        if (a.mode === "advance") {
          if (a.first !== entry.watched_episodes + 1) throw stale();
          advance(a.last, moment);
        } else if (a.last > entry.watched_episodes)
          throw new AppError(422, "只能补录已经看过的集数");
        const seen = new Set(old.map((e) => e.episode_number));
        for (let n = a.first; n <= a.last; n++) {
          if (a.mode === "history" && seen.has(n)) continue;
          old.push({
            id: "local:" + a.id + ":" + n,
            entry_id: id,
            episode_number: n,
            watched_at: moment,
          });
          affected++;
        }
      }
      if (!affected) return { shelf, entry, affected };
      if (!row.last_watched_at || Date.parse(moment) > Date.parse(row.last_watched_at))
        row.last_watched_at = moment;
      if (
        a.mode === "advance" &&
        entry.last_watched_at &&
        Date.parse(entry.last_watched_at) > Date.parse(moment)
      )
        row.last_watched_at = entry.last_watched_at;
      patch.events = { [id]: old };
      break;
    }
    case "complete":
      if (!finished(entry)) throw stale();
      row.watch_status = "completed";
      row.personal_rating = a.rating;
      break;
    case "note": {
      const rows = [...(shelf.index.notes[id] ?? [])],
        i = rows.findIndex((n) => n.id === a.noteId);
      if (a.method === "POST" ? i !== -1 : i === -1 || rows[i].version !== a.version) throw stale();
      const note = {
        body: a.body,
        episode_number: a.episode_number,
        position_seconds: a.position_seconds,
      };
      if (a.method === "POST")
        rows.unshift({ ...note, id: a.noteId, created_at: a.at, version: 1 });
      else if (a.method === "DELETE") rows.splice(i, 1);
      else rows[i] = { ...rows[i], ...note, version: rows[i].version + 1 };
      patch = { notes: { [id]: rows } };
      break;
    }
  }
  return {
    shelf: mergeShelf(shelf, {
      kind: "delta",
      patch,
      cursor: shelf.cursor,
      minutes: shelf.minutes,
      settingsVersion: shelf.settingsVersion,
    }),
    entry: a.kind === "note" ? entry : row,
    affected,
  };
}

export function actionGroup(a: Action) {
  if (a.kind === "note") return "n:" + a.noteId;
  if (a.kind !== "reading") return "e:" + a.entryId;
  const patch = a.noteChange;
  return "b:" + a.entryId + (patch ? ":note:" + (patch.after ?? patch.before)!.id : "");
}

// The canonical cache never contains provisional data. Rebuild just the overlay
// when a reply, a conflict or another tab changes the queue.
export function projectShelf(base: Shelf, pending: Pending[]) {
  let result = base;
  const blocked = new Set<string>();
  for (const { action: a, failure } of pending) {
    const key = actionGroup(a);
    if (failure) blocked.add(key);
    if (blocked.has(key)) continue;
    try {
      result =
        a.kind === "reading"
          ? { ...result, organizer: updateReading(result.organizer, a) }
          : predict(result, a).shelf;
    } catch {
      blocked.add(key);
    }
  }
  return result;
}
