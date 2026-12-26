import type { Book } from "./reading.ts";
import type { ReadingVolume } from "./reading-extra.ts";
import { maxPriceCents } from "./reading-extra.ts";
import { AppError } from "./library.ts";

export function ordinal(v: ReadingVolume) {
  if (v.kind !== "volume") return null;
  const match = v.label.trim().match(/^(?:第\s*)?(\d+)(?:\s*卷)?$/);
  const n = Number(match?.[1]);
  return n > 0 && n <= 1e7 ? n : null;
}

export function blank(book: Book, n: number): ReadingVolume {
  return {
    id: "",
    kind: "volume",
    label: "第 " + n + " 卷",
    status: n <= book.volume ? "completed" : "planned",
    owned: false,
    rating: null,
    cover: null,
    page: 0,
    pages: null,
    review: null,
    date: null,
  };
}

// Decimal input and integer cents keep totals exact, including zero-priced gifts.
export function priceInCents(raw: string): number | undefined {
  const text = raw.trim();
  if (!text) return;
  if (!/^\d+(?:\.\d{1,2})?$/.test(text))
    throw new AppError(422, "请填写非负金额，最多保留两位小数");
  const [whole, fraction = ""] = text.split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (cents > maxPriceCents) throw new AppError(422, "每册价格不能超过 999999.99 元");
  return cents;
}
export const money = (cents: number) =>
  "¥" +
  (cents / 100).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function cabinetNames(books: Book[]) {
  return Array.from(
    new Set(books.flatMap((b) => b.extra?.cabinets?.map((c) => c.name) ?? [])),
  ).sort((a, b) => a.localeCompare(b, "zh-CN", { numeric: true }));
}
export function inCabinet(books: Book[], name: string, ordered: boolean) {
  if (!name) return books;
  const ranks = new Map<string, number>();
  const members = books.filter((book) => {
    const member = book.extra?.cabinets?.find((c) => c.name === name);
    if (!member) return false;
    ranks.set(book.id, member.position);
    return true;
  });
  return ordered ? members.sort((a, b) => ranks.get(a.id)! - ranks.get(b.id)!) : members;
}

// Collect only actual copies. Even a very large series has at most one gap per
// held number, and paging a distant gap never constructs all earlier volumes.
export function inventory(book: Book) {
  const volumes = book.extra?.volumes ?? [];
  let owned = 0,
    priced = 0,
    cents = 0;
  let extent = Math.max(book.totalVolumes ?? 0, book.volume);
  const held = new Set<number>();
  for (const v of volumes) {
    const n = ordinal(v);
    if (n) extent = Math.max(extent, n);
    if (v.owned) {
      owned++;
      if (n) held.add(n);
    }
    if (v.priceCents != null) {
      priced++;
      cents += v.priceCents;
    }
  }
  const gaps: { from: number; to: number }[] = [];
  let start = 1;
  for (const n of Array.from(held).sort((a, b) => a - b)) {
    if (n > start) gaps.push({ from: start, to: n - 1 });
    start = n + 1;
  }
  if (start <= extent) gaps.push({ from: start, to: extent });
  return { owned, priced, cents, extent, missing: extent - held.size, gaps };
}
export type Inventory = ReturnType<typeof inventory>;
export const perLayer = 60;
export type CaseFilter = "all" | "owned" | "missing";

export function layer(book: Book, info: Inventory, filter: CaseFilter, index: number) {
  const byNumber = new Map<number, ReadingVolume>();
  const specials: ReadingVolume[] = [];
  for (const v of book.extra?.volumes ?? []) {
    const n = ordinal(v);
    if (n && !byNumber.has(n)) byNumber.set(n, v);
    else specials.push(v);
  }
  const owned =
    filter === "owned"
      ? [
          ...Array.from(byNumber.entries())
            .sort(([a], [b]) => a - b)
            .map(([, v]) => v),
          ...specials,
        ].filter((v) => v.owned)
      : [];
  const length =
    filter === "missing"
      ? info.missing
      : filter === "owned"
        ? owned.length
        : Math.max(1, info.extent + specials.length);
  const pages = Math.max(1, Math.ceil(length / perLayer));
  const current = Math.max(0, Math.min(index, pages - 1));
  const start = current * perLayer;
  const row: ReadingVolume[] = [];
  if (filter === "owned") return { row: owned.slice(start, start + perLayer), pages, current };
  if (filter === "all") {
    for (let i = start; i < Math.min(start + perLayer, length); i++)
      row.push(
        i < info.extent
          ? (byNumber.get(i + 1) ?? blank(book, i + 1))
          : (specials[i - info.extent] ?? blank(book, 1)),
      );
  } else {
    let skip = start;
    for (const { from, to } of info.gaps) {
      if (skip > to - from) {
        skip -= to - from + 1;
        continue;
      }
      for (let i = from + skip; i <= to && row.length < perLayer; i++)
        row.push(byNumber.get(i) ?? blank(book, i));
      if (row.length === perLayer) break;
      skip = 0;
    }
  }
  return { row, pages, current };
}
