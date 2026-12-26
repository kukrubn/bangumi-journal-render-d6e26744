import { lookupTerm, type BookHit, type BookProvider, type BookSeed } from "./book-catalog.ts";
import type { Book } from "./reading.ts";

export type CatalogTerm = ReturnType<typeof lookupTerm>;
export type SourceMode = BookProvider | "both";
export const providerName = { bangumi: "Bangumi", neodb: "NeoDB", both: "联合搜索" };

export function catalogTerms(text: string, mode: SourceMode, asTitle = false): CatalogTerm[] {
  if (mode !== "both") return [lookupTerm(text, mode, asTitle)];
  // URLs and IDs have exactly one owner. Never pass a link to the other service.
  const value = text.trim();
  const preferred =
    /^[a-zA-Z0-9]{22}$/.test(value) || /^\d{10}$|^\d{13}$/.test(value) ? "neodb" : "bangumi";
  const term = lookupTerm(value, asTitle ? "bangumi" : preferred, asTitle);
  if (term.byId || (!asTitle && preferred === "neodb")) return [term];
  return [term, { ...term, provider: "neodb" }];
}

export function sourceOf(book: Pick<Book, "bangumiId" | "neodbId" | "url">): CatalogTerm | null {
  if (book.bangumiId) return { provider: "bangumi", q: String(book.bangumiId), byId: true };
  // v1.5 records may only carry the old canonical NeoDB link.
  const id =
    book.neodbId ??
    /^https:\/\/neodb\.social\/book\/([A-Za-z0-9]{22})\/?$/.exec(book.url ?? "")?.[1];
  return id ? { provider: "neodb", q: id, byId: true } : null;
}

const norm = (s?: string | null) =>
  (s ?? "")
    .normalize("NFKC")
    .replace(/[\s・·]/g, "")
    .toLowerCase();
const author = (s?: string | null) => norm(s).replace(/^(?:\[日\]|\(日\)|【日】)/, "");
function identity({ seed }: BookHit) {
  return { title: norm(seed.title), author: author(seed.author), original: norm(seed.original) };
}
function sameWork(a: ReturnType<typeof identity>, b: ReturnType<typeof identity>) {
  const aa = a.author,
    ab = b.author;
  const oa = a.original,
    ob = b.original;
  if ((aa && ab && aa !== ab) || (oa && ob && oa !== ob)) return false;
  const sameTitle = a.title === b.title;
  if (!sameTitle) {
    // A translated title may match the original on the other source.
    return !!aa && aa === ab && (oa === b.title || ob === a.title);
  }
  return (!!aa && aa === ab) || (!!oa && oa === ob);
}

// Preserve each selectable edition. Only pair an unambiguous match between
// sources, never collapse two volumes from the same provider.
export function groupHits(bangumi: BookHit[], neodb: BookHit[]): BookHit[][] {
  const unique = (hits: BookHit[]) => [...new Map(hits.map((h) => [h.url, h])).values()];
  const first = unique(bangumi),
    second = unique(neodb);
  const ids = second.map(identity);
  const matches = first.map(identity).map((a) => second.filter((_, i) => sameWork(a, ids[i])));
  const counts = new Map<BookHit, number>();
  for (const row of matches) for (const b of row) counts.set(b, (counts.get(b) ?? 0) + 1);
  const used = new Set<BookHit>();
  const groups = first.map((hit, i) => {
    const [b] = matches[i];
    if (matches[i].length !== 1 || counts.get(b) !== 1) return [hit];
    used.add(b);
    return [hit, b];
  });
  return [...groups, ...second.filter((b) => !used.has(b)).map((b) => [b])];
}

const fields = [
  "title",
  "original",
  "author",
  "artist",
  "format",
  "publication",
  "cover",
  "totalVolumes",
  "totalChapters",
  "latestChapter",
] as const;
export type CatalogField = (typeof fields)[number];
export type CatalogChange = {
  field: CatalogField;
  before: string;
  after: string;
  blocked?: string;
};
export type CurrentFields = (name: CatalogField | "chapter" | "volume") => string;
export function catalogChanges(seed: BookSeed, current: CurrentFields): CatalogChange[] {
  const result: CatalogChange[] = [];
  for (const field of fields) {
    const next = seed[field],
      before = current(field).trim();
    if (
      next == null ||
      next === "" ||
      String(next) === before ||
      (field === "publication" && next === "unknown") ||
      (field === "format" && next === "other")
    )
      continue;
    const change: CatalogChange = { field, before, after: String(next) };
    if (field === "totalVolumes" && Number(next) < Number(current("volume")))
      change.blocked = "少于已读卷数";
    if (
      field === "totalChapters" &&
      Number(next) < Math.max(Number(current("chapter")), Number(current("latestChapter")))
    )
      change.blocked = "少于已读或已记录的最新进度";
    if (field === "latestChapter") {
      if (Number(next) < Math.max(Number(before), Number(current("chapter"))))
        change.blocked = "目录进度较旧";
      else if (Number(current("totalChapters")) && Number(next) > Number(current("totalChapters")))
        change.blocked = "超出当前总数";
    }
    result.push(change);
  }
  return result;
}
