import { emptyExtra, hasBookcaseDetails, parseExtra, type ReadingExtra } from "./reading-extra.ts";
import { parseCustomCover } from "./reading-cover.ts";
import { operationId } from "./operation-id.ts";
import {
  AppError,
  httpUrl,
  integer,
  isoDate,
  optionalText,
  record,
  shanghaiDay,
  uuid,
} from "./library.ts";
export type ReadingKind = "manga" | "novel";
export type ReadingStatus = "planned" | "reading" | "completed" | "on_hold" | "dropped";
export type Publication = "ongoing" | "finished" | "hiatus" | "unknown";
export type Format =
  | "jp_manga"
  | "cn_manga"
  | "kr_manga"
  | "light_novel"
  | "cn_web"
  | "jp_web"
  | "other";
export type ReadingNote = { id: string; body: string; location: string; day: string };
export type ReadingEvent = {
  day: string;
  chapters: number;
  volumes: number;
  minutes: number;
  words: number;
};
export type Book = {
  id: string;
  revision?: string;
  extra?: ReadingExtra;
  kind: ReadingKind;
  title: string;
  original: string | null;
  author: string | null;
  artist: string | null;
  format: Format;
  publication: Publication;
  cover: string | null;
  customCover?: string;
  url: string | null;
  bangumiId: number | null;
  neodbId?: string;
  status: ReadingStatus;
  volume: number;
  chapter: number;
  totalVolumes: number | null;
  totalChapters: number | null;
  latestChapter: number | null;
  rating: number | null;
  tags: string[];
  animeId: string | null;
  words: number;
  minutes: number;
  review: string | null;
  notes: ReadingNote[];
  events: ReadingEvent[];
  createdAt: string;
  updatedAt: string;
};
export function newBook(kind: ReadingKind): Book {
  const now = new Date().toISOString();
  return {
    id: operationId(),
    kind,
    title: "",
    original: null,
    author: null,
    artist: null,
    format: kind === "manga" ? "jp_manga" : "light_novel",
    publication: "unknown",
    cover: null,
    url: null,
    bangumiId: null,
    status: "planned",
    volume: 0,
    chapter: 0,
    totalVolumes: null,
    totalChapters: null,
    latestChapter: null,
    rating: null,
    tags: [],
    animeId: null,
    words: 0,
    minutes: 0,
    review: null,
    notes: [],
    events: [],
    createdAt: now,
    updatedAt: now,
  };
}

function invalid(label: string): never {
  throw new AppError(422, label + "格式不正确");
}
function textField(raw: unknown, limit: number, label: string) {
  const v = optionalText(raw);
  if (v && (v.length > limit || v.includes("\0"))) invalid(label);
  return v;
}
function choice<T extends string>(v: unknown, list: readonly T[], label: string): T {
  if (!list.includes(v as T)) invalid(label);
  return v as T;
}
const date = (v: unknown) => isoDate(v) ?? invalid("阅读日期");
const stamp = (v: unknown) =>
  typeof v === "string" &&
  v.length === 24 &&
  Number.isFinite(Date.parse(v)) &&
  new Date(v).toISOString() === v
    ? v
    : invalid("阅读时间");
const number = (v: unknown, label: string, max = 10000000) =>
  integer(v, 0, max, label) ?? invalid(label);
function array<T>(v: unknown, max: number, parse: (r: unknown) => T): T[] {
  if (!Array.isArray(v) || v.length > max) invalid("书架");
  return v.map(parse);
}
function unique(values: string[], label: string) {
  if (new Set(values).size !== values.length) throw new AppError(422, label + "有重复");
}

export function parseReadingNote(r: unknown): ReadingNote {
  const n = record(r);
  const body = textField(n.body, 4000, "笔记") ?? "",
    location = textField(n.location, 120, "书签") ?? "";
  if (!body && !location) invalid("笔记内容");
  return { id: uuid(n.id), body, location, day: date(n.day) };
}
export function parseBook(raw: unknown): Book {
  const b = record(raw);
  const kind = choice(b.kind, ["manga", "novel"], "书籍类型");
  const chapters = (v: unknown) => {
    if (
      typeof v !== "number" ||
      !Number.isFinite(v) ||
      v < 0 ||
      v > 10000000 ||
      (kind === "manga" ? Number(v.toFixed(2)) !== v : !Number.isInteger(v))
    )
      invalid("章节进度");
    return v;
  };
  const optionalCount = (v: unknown) => (v == null ? null : chapters(v) || invalid("总章节"));
  const volume = number(b.volume, "已读卷数"),
    chapter = chapters(b.chapter);
  const totalVolumes = integer(b.totalVolumes, 1, 10000000, "总卷数"),
    totalChapters = optionalCount(b.totalChapters);
  const latestChapter = b.latestChapter == null ? null : chapters(b.latestChapter);
  if (
    (totalVolumes !== null && volume > totalVolumes) ||
    (totalChapters !== null && Math.max(chapter, latestChapter ?? 0) > totalChapters)
  )
    throw new AppError(422, "已读或更新进度超过总数，请核对卷数、章节数");
  const tags = array(b.tags, 20, (r) => textField(r, 32, "标签") ?? invalid("标签"));
  const notes = array(b.notes, 1000, parseReadingNote);
  const events = array(b.events, 20000, (r) => {
    const e = record(r);
    return {
      day: date(e.day),
      chapters: chapters(e.chapters),
      volumes: number(e.volumes, "卷数"),
      minutes: number(e.minutes, "阅读分钟"),
      words: number(e.words, "阅读字数", 1e10),
    };
  });
  unique(
    notes.map((n) => n.id),
    "笔记",
  );
  unique(
    events.map((e) => e.day),
    "阅读日期",
  );
  const link = (v: unknown, label: string) => textField(httpUrl(v, label), 2048, label);
  if (
    b.neodbId !== undefined &&
    (typeof b.neodbId !== "string" || !/^[A-Za-z0-9]{22}$/.test(b.neodbId))
  )
    invalid("NeoDB 条目 ID");
  return {
    id: uuid(b.id),
    ...(b.extra === undefined ? {} : { extra: parseExtra(b.extra) }),
    ...(b.revision ? { revision: uuid(b.revision) } : {}),
    kind,
    title: textField(b.title, 300, "书名") ?? invalid("书名"),
    original: textField(b.original, 300, "原名"),
    author: textField(b.author, 160, "作者"),
    artist: textField(b.artist, 160, "绘者"),
    format:
      kind === "manga"
        ? choice(b.format, ["jp_manga", "cn_manga", "kr_manga", "other"], "漫画分类")
        : choice(b.format, ["light_novel", "cn_web", "jp_web", "other"], "小说分类"),
    publication: choice(b.publication, ["ongoing", "finished", "hiatus", "unknown"], "连载状态"),
    cover: link(b.cover, "封面"),
    ...(b.customCover === undefined ? {} : { customCover: parseCustomCover(b.customCover) }),
    url: link(b.url, "阅读链接"),
    bangumiId: integer(b.bangumiId, 1, 2147483647, "Bangumi ID"),
    ...(b.neodbId === undefined ? {} : { neodbId: b.neodbId }),
    status: choice(b.status, ["planned", "reading", "completed", "on_hold", "dropped"], "阅读状态"),
    volume,
    chapter,
    totalVolumes,
    totalChapters,
    latestChapter,
    rating: integer(b.rating, 1, 10, "评分"),
    tags: [...new Set(tags)],
    animeId: b.animeId == null ? null : uuid(b.animeId),
    words: number(b.words, "累计字数", 1e10),
    minutes: number(b.minutes, "累计分钟"),
    review: textField(b.review, 4000, "短评"),
    notes,
    events,
    createdAt: stamp(b.createdAt),
    updatedAt: stamp(b.updatedAt),
  };
}
export function parseBooks(raw: unknown): Book[] {
  const books = array(raw, 3000, parseBook);
  if (books.some((b) => !b.revision)) invalid("书籍版本");
  unique(
    books.map((b) => b.id),
    "书籍标识",
  );
  unique(
    books.flatMap((b) => (b.bangumiId ? [String(b.bangumiId)] : [])),
    "Bangumi 收藏",
  );
  return books;
}

export type BookAction = {
  id: string;
  entryId: string;
  kind: "reading";
  at: string;
  expected: string | null;
  book: Book | null;
  // Marker on the original action, not the network request. An older PWA's offline
  // queue can be sent by a newer PWA after the next launch.
  coverAware?: true;
  studioAware?: true;
  noteChange?: { before: ReadingNote | null; after: ReadingNote | null };
};
export function mayDropLegacyCover(action: BookAction) {
  return (
    !action.coverAware &&
    !action.noteChange &&
    !!action.expected &&
    !!action.book &&
    !action.book.customCover
  );
}
export const legacyCoverConflict = "这本书已有自定义封面，请更新应用后再记录，避免覆盖封面";

export function legacyBookConflict(action: BookAction, current: Book) {
  if (current.customCover && mayDropLegacyCover(action)) return legacyCoverConflict;
  if (
    !action.studioAware &&
    action.book &&
    !action.noteChange &&
    action.expected &&
    (current.neodbId || hasBookcaseDetails(current.extra))
  )
    return "这本书有新版书柜或来源资料，请更新应用后再记录，避免覆盖";
}

export function parseNoteChange(raw: unknown) {
  const data = record(raw);
  const before = data.before === null ? null : parseReadingNote(data.before);
  const after = data.after === null ? null : parseReadingNote(data.after);
  if ((!before && !after) || (before && after && before.id !== after.id)) invalid("笔记修改");
  return { before, after };
}
function diffNote(current: Book, next: Book) {
  // Keep the provisional book in the outbox for manual recovery, but only send the changed note.
  const withoutNotes = (b: Book) =>
    JSON.stringify({ ...parseBook(b), updatedAt: null, revision: null, notes: [] });
  if (withoutNotes(current) !== withoutNotes(next)) return;
  const a = new Map(current.notes.map((n) => [n.id, n])),
    b = new Map(next.notes.map((n) => [n.id, n]));
  const changed = [...new Set([...a.keys(), ...b.keys()])].filter(
    (id) => JSON.stringify(a.get(id)) !== JSON.stringify(b.get(id)),
  );
  if (changed.length === 1)
    return { before: a.get(changed[0]) ?? null, after: b.get(changed[0]) ?? null };
}
export function editBook(
  current: Book | undefined,
  draft: Book | null,
  log = true,
  now = new Date(),
): BookAction {
  if (!current && !draft) invalid("书籍");
  const id = operationId(),
    at = now.toISOString();
  const command: BookAction = {
    id,
    entryId: (current ?? draft)!.id,
    at,
    kind: "reading",
    expected: current?.revision ?? null,
    book: null,
  };
  if (!draft) return command;
  if (draft.revision !== current?.revision || (current && current.id !== draft.id))
    throw new AppError(409, "书架已更新，请关闭编辑框后重新打开");
  const next = parseBook({
    ...draft,
    createdAt: current?.createdAt ?? at,
    updatedAt: at,
    revision: id,
    events: current?.events ?? [],
  });
  if (current && log) {
    const day = shanghaiDay(now);
    const delta = {
      chapters: Math.max(0, Math.floor(next.chapter) - Math.floor(current.chapter)),
      volumes: Math.max(0, next.volume - current.volume),
      minutes: Math.max(0, next.minutes - current.minutes),
      words: Math.max(0, next.words - current.words),
    };
    if (Object.values(delta).some((n) => n > 0)) {
      next.extra = { ...emptyExtra(), ...next.extra, lastReadAt: at };
      const row = next.events.find((e) => e.day === day);
      if (row) {
        for (const k of Object.keys(delta) as (keyof typeof delta)[])
          row[k] = +(row[k] + delta[k]).toFixed(2);
      } else next.events.push({ day, ...delta });
      if (next.status === "planned" && current.status === "planned") next.status = "reading";
    }
  }
  const change = current && current.notes !== draft.notes ? diffNote(current, next) : undefined;
  return {
    ...command,
    book: next,
    ...(change
      ? { noteChange: change }
      : current
        ? { coverAware: true as const, studioAware: true as const }
        : {}),
  };
}
export function applyBook(books: Book[], change: BookAction): Book[] {
  const { book, entryId, expected, id } = change;
  const prev = books.find((b) => b.id === entryId);
  if (book && (book.id !== entryId || book.revision !== id || book.updatedAt !== change.at))
    invalid("书籍版本");
  if (prev?.revision === id) return books;
  if (change.noteChange) {
    if (!prev) throw new AppError(409, "作品已被移除");
    const { before, after } = change.noteChange;
    const target = (before ?? after)!.id;
    const old = prev.notes.find((n) => n.id === target);
    if (JSON.stringify(old ? parseReadingNote(old) : null) !== JSON.stringify(before))
      throw new AppError(409, "这条笔记已在另一端修改，请核对");
    const notes = prev.notes.filter((n) => n.id !== target);
    if (after) notes.unshift(after);
    if (notes.length > 1000) invalid("笔记数量");
    return [
      { ...prev, notes, revision: id, updatedAt: change.at },
      ...books.filter((b) => b.id !== entryId),
    ];
  }
  if (!book && !prev) return books;
  if (
    (expected === null && prev) ||
    (expected !== null && prev?.revision !== expected) ||
    (prev && book && prev.kind !== book.kind)
  )
    throw new AppError(409, "这本书已在另一端修改，请核对后重新记录");
  const others = books.filter((b) => b.id !== entryId);
  if (!book) return others;
  const conflict = prev && legacyBookConflict(change, prev);
  if (conflict) throw new AppError(409, conflict);
  if (book.bangumiId && others.some((b) => b.bangumiId === book.bangumiId))
    throw new AppError(409, "这部作品已在书架中");
  return [book, ...others];
}
