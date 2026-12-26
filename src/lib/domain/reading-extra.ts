import {
  AppError,
  record,
  uuid,
  isoDate,
  integer,
  optionalText,
  httpUrl,
  shanghaiDay,
} from "./library.ts";
import type { Book } from "./reading.ts";
import { parseCustomCover } from "./reading-cover.ts";

export const cadenceLabels = {
  irregular: "不定期",
  daily: "每日",
  weekly: "每周",
  biweekly: "每两周",
  monthly: "每月",
};
export const volumeKinds = { volume: "正卷", extra: "番外", special: "特别篇" };
export const volumeStates = { planned: "未读", reading: "在读", completed: "已读" };
export type Cabinet = { name: string; position: number };
export const maxCabinets = 16;
export const maxPriceCents = 99_999_999;
export const maxSpineBytes = 12 * 1024;
export type ReadingVolume = {
  id: string;
  label: string;
  kind: keyof typeof volumeKinds;
  status: keyof typeof volumeStates;
  owned: boolean;
  cover: string | null;
  date: string | null;
  rating: number | null;
  review: string | null;
  page: number;
  pages: number | null;
  // Omit unset fields so old volumes round-trip byte-for-byte in backups.
  priceCents?: number;
  boughtOn?: string;
  channel?: string;
  edition?: string;
  spineColor?: string;
  spineText?: string;
  spineImage?: string; // "cover", a remote image URL, or a compact JPEG thumbnail
};
export type ReadingExtra = {
  volumes: ReadingVolume[];
  cabinets?: Cabinet[];
  checkCatalog?: boolean;
  cadence: keyof typeof cadenceLabels;
  anchor: string | null;
  intervalSize: number;
  goal: number | null;
  goalUnit: "chapters" | "words";
  wordsPerChapter: number | null;
  quiet: boolean;
  lastReadAt: string | null;
  pauses: { day: string; paused: boolean }[];
  updates: { day: string; chapter: number }[];
};

export const emptyExtra = (): ReadingExtra => ({
  volumes: [],
  cadence: "irregular",
  anchor: null,
  intervalSize: 1,
  goal: null,
  goalUnit: "chapters",
  wordsPerChapter: null,
  quiet: true,
  lastReadAt: null,
  pauses: [],
  updates: [],
});

function fail(name: string): never {
  throw new AppError(422, name + "格式不正确");
}
const choice = <T extends string>(v: unknown, labels: Record<T, unknown>, name: string): T =>
  typeof v === "string" && Object.hasOwn(labels, v) ? (v as T) : fail(name);
const bool = (v: unknown, label: string) => (typeof v === "boolean" ? v : fail(label));
const date = (d: unknown) => isoDate(d) ?? fail("日期");
export function hasBookcaseDetails(extra?: ReadingExtra) {
  return !!(
    extra?.cabinets?.length ||
    extra?.volumes.some(
      (v) =>
        v.priceCents != null ||
        v.boughtOn ||
        v.channel ||
        v.edition ||
        v.spineColor ||
        v.spineText ||
        v.spineImage,
    )
  );
}
function text(raw: unknown, max: number, label: string) {
  const s = optionalText(raw);
  if (s && (s.length > max || s.includes("\0"))) fail(label);
  return s;
}
function list<T>(value: unknown, max: number, parse: (r: Record<string, unknown>) => T) {
  if (!Array.isArray(value) || value.length > max) fail("阅读补充信息");
  return value.map((v) => parse(record(v)));
}
export function parseVolume(raw: unknown): ReadingVolume {
  const v = record(raw);
  const pages = integer(v.pages, 1, 1000000, "总页数");
  const page = integer(v.page, 0, pages ?? 1000000, "页码") ?? 0;
  const priceCents = integer(v.priceCents, 0, maxPriceCents, "购入金额（分）");
  const boughtOn = optionalText(v.boughtOn);
  const channel = text(v.channel, 80, "购买渠道");
  const edition = text(v.edition, 60, "版本");
  const spineColor = text(v.spineColor, 7, "书脊颜色");
  if (spineColor && !/^#[\da-fA-F]{6}$/.test(spineColor)) fail("书脊颜色");
  const spineText = text(v.spineText, 60, "书脊文字");
  let spineImage = optionalText(v.spineImage);
  if (spineImage?.startsWith("data:")) {
    if (spineImage.length > "data:image/jpeg;base64,".length + (maxSpineBytes / 3) * 4)
      fail("书脊图片大小");
    spineImage = parseCustomCover(spineImage);
  } else if (spineImage && spineImage !== "cover") {
    spineImage = text(httpUrl(spineImage, "书脊图片"), 2048, "书脊图片");
  }
  return {
    id: uuid(v.id).toLowerCase(),
    label: text(v.label, 80, "分卷名") ?? fail("分卷名"),
    kind: choice(v.kind, volumeKinds, "分卷类型"),
    status: choice(v.status, volumeStates, "分卷状态"),
    owned: bool(v.owned, "收藏"),
    cover: httpUrl(text(v.cover, 2048, "分卷封面")),
    date: v.date == null ? null : date(v.date),
    rating: integer(v.rating, 1, 10, "分卷评分"),
    review: text(v.review, 4000, "分卷感想"),
    page,
    pages,
    ...(priceCents === null ? {} : { priceCents }),
    ...(boughtOn && { boughtOn: date(boughtOn) }),
    ...(channel && { channel }),
    ...(edition && { edition }),
    ...(spineColor && { spineColor }),
    ...(spineText && { spineText }),
    ...(spineImage && { spineImage }),
  };
}
export function parseExtra(raw: unknown): ReadingExtra {
  const e = { ...emptyExtra(), ...record(raw) } as Record<string, unknown>;
  const volumes = list(e.volumes, 3000, parseVolume);
  if (new Set(volumes.map((v) => v.id)).size !== volumes.length) fail("分卷标识");
  const cabinets = list(e.cabinets ?? [], maxCabinets, (c) => ({
    name: text(c.name, 32, "书柜名") ?? fail("书柜名"),
    position: integer(c.position, 1, 99999, "柜内排序") ?? fail("柜内排序"),
  }));
  if (new Set(cabinets.map((c) => c.name)).size !== cabinets.length)
    throw new AppError(422, "同一部作品不能重复放入同名书柜");
  const cadence = choice(e.cadence, cadenceLabels, "更新规律");
  const anchor = e.anchor == null ? null : date(e.anchor);
  if (cadence !== "irregular" && !anchor) throw new AppError(422, "请选择更新基准日");
  const goalUnit = choice(e.goalUnit, { chapters: 1, words: 1 }, "目标单位");
  const goal = integer(e.goal, 1, goalUnit === "words" ? 1e10 : 1e7, "积攒目标");
  const wordsPerChapter = integer(e.wordsPerChapter, 1, 1e6, "每章字数");
  if (goal && goalUnit === "words" && !wordsPerChapter)
    throw new AppError(422, "字数目标需要填写每章平均字数");
  const stamp = e.lastReadAt;
  if (
    stamp !== null &&
    (typeof stamp !== "string" ||
      stamp.length !== 24 ||
      !Number.isFinite(Date.parse(stamp)) ||
      new Date(stamp).toISOString() !== stamp)
  )
    fail("上次阅读时间");
  const updates = list(e.updates, 12, (u) => {
    const chapter = u.chapter;
    if (
      typeof chapter !== "number" ||
      !Number.isFinite(chapter) ||
      chapter < 0 ||
      chapter > 1e7 ||
      Number(chapter.toFixed(2)) !== chapter
    )
      fail("更新章节");
    return { day: date(u.day), chapter };
  });
  const pauses = list(e.pauses, 1000, (p) => ({
    day: date(p.day),
    paused: bool(p.paused, "休刊"),
  }));
  return {
    volumes,
    ...(cabinets.length ? { cabinets } : {}),
    ...(e.checkCatalog === true ? { checkCatalog: true } : {}),
    cadence,
    anchor,
    intervalSize: integer(e.intervalSize, 1, 1e5, "每次更新量") ?? 1,
    goal,
    goalUnit,
    wordsPerChapter,
    quiet: bool(e.quiet, "养书提醒"),
    lastReadAt: stamp,
    pauses,
    updates,
  };
}

// Only explicit, observed changes count toward backlog. Estimates never change progress.
export function trackReleases(before: Book | undefined, next: Book, today = shanghaiDay()): Book {
  const paused = next.publication === "hiatus";
  const changed = before && next.latestChapter !== before.latestChapter;
  const pauseChanged = (before?.publication === "hiatus") !== paused;
  if (!pauseChanged && !changed) return next;
  const e = { ...emptyExtra(), ...next.extra };
  if (pauseChanged) {
    e.pauses = [...e.pauses, { day: today, paused }].slice(-1000);
    if (!paused) e.updates = [];
  }
  if (changed) {
    const latest = next.latestChapter;
    const reset = latest === null || latest < (before.latestChapter ?? 0);
    e.updates = reset ? [] : e.updates.filter((u) => u.day < today);
    if (latest !== null) e.updates = [...e.updates, { day: today, chapter: latest }].slice(-12);
  }
  return { ...next, extra: e };
}

const dayMs = 86400000;
function dayOf(t: number) {
  if (!Number.isFinite(t) || t > Date.UTC(9999, 11, 31)) return null;
  return new Date(t).toISOString().slice(0, 10);
}
// Monthly updates on the 31st land on the last day of a short month, without
// moving the original anchor for the following month. Weekdays are in Shanghai.
export function nextRelease(e: ReadingExtra, today: string, skip = 0): string | null {
  if (!e.anchor || e.cadence === "irregular") return null;
  const start = Date.parse(e.anchor),
    now = Date.parse(today);
  if (e.cadence !== "monthly") {
    const span = { daily: 1, weekly: 7, biweekly: 14 }[e.cadence] * dayMs;
    return dayOf(start + (Math.max(0, Math.ceil((now - start) / span)) + skip) * span);
  }
  const first = new Date(start),
    current = new Date(now);
  const months = Math.max(
    0,
    (current.getUTCFullYear() - first.getUTCFullYear()) * 12 +
      current.getUTCMonth() -
      first.getUTCMonth(),
  );
  function month(n: number) {
    const end = new Date(start);
    end.setUTCMonth(first.getUTCMonth() + n + 1, 0);
    end.setUTCDate(Math.min(end.getUTCDate(), first.getUTCDate()));
    return end.getTime();
  }
  return dayOf(month(months + (month(months) < now ? 1 : 0) + skip));
}
export function unreadChapters(book: Book) {
  const latest =
    book.publication === "finished"
      ? (book.totalChapters ?? book.latestChapter)
      : book.latestChapter;
  return latest === null ? null : Math.max(0, Math.floor(latest) - Math.floor(book.chapter));
}
export function readingPlan(book: Book, today = shanghaiDay()) {
  const e = book.extra ?? emptyExtra();
  const active = book.status === "reading" || book.status === "planned";
  const unread = unreadChapters(book);
  const updatable =
    book.publication !== "hiatus" &&
    book.publication !== "finished" &&
    (book.totalChapters === null ||
      Math.max(book.latestChapter ?? 0, book.chapter) < book.totalChapters);
  const next = updatable ? nextRelease(e, today) : null;
  const previous = e.updates.at(-1);
  const updatedToday =
    !!previous && previous.day === today && previous.chapter === book.latestChapter;
  const dueToday = next === today;
  const words = e.goalUnit === "words",
    per = words ? (e.wordsPerChapter ?? 0) : 1;
  const amount = unread === null ? null : unread * per;
  const ready = !!e.goal && amount !== null && amount >= e.goal;
  const quiet = !!e.goal && e.quiet && !ready;
  const notify = active && !quiet && (ready || (updatedToday ? !!unread : dueToday));
  let eta: string | null = null;
  if (updatable && e.goal && amount !== null && !ready && per) {
    const chapters = Math.ceil((e.goal - amount) / per);
    const enough =
      book.totalChapters === null ||
      Math.floor(book.totalChapters) - Math.floor(book.chapter) >= Math.ceil(e.goal / per);
    if (enough && next)
      eta = nextRelease(
        e,
        today,
        Math.ceil(chapters / e.intervalSize) - 1 + (updatedToday && dueToday ? 1 : 0),
      );
    else if (enough && previous && e.updates.length > 1) {
      const first = e.updates[0];
      const span = Date.parse(previous.day) - Date.parse(first.day);
      const added = previous.chapter - first.chapter;
      if (span > 0 && added > 0)
        eta = dayOf(Date.parse(today) + Math.ceil((chapters * span) / (added * dayMs)) * dayMs);
    }
  }
  return {
    active,
    unread,
    next,
    dueToday,
    updatedToday,
    goal: e.goal,
    words,
    amount,
    ready,
    quiet,
    notify,
    eta,
  };
}
