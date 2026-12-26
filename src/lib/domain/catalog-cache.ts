import { publicBookPage, type BookPage } from "./book-catalog.ts";
import type { CatalogTerm } from "./catalog-selection.ts";
import type { ReadingKind } from "./reading.ts";

export const catalogCacheName = "journal-book-cache-v1";
export const catalogMaxAge = 7 * 86400000;
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type Cached = { key: string; saved: number; page: BookPage };
type Scope = { ownerId: string; kind: ReadingKind; term: CatalogTerm; page: number };

// The index contains no raw account, search string, input URL or query string.
// Cache data is only public metadata. Browser storage remains device-local.
async function digest(text: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), (x) => x.toString(16).padStart(2, "0")).join("");
}
function load(storage: Store, now: number): Cached[] {
  const text = storage.getItem(catalogCacheName);
  if (!text) return [];
  let rows: Cached[];
  try {
    rows = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(rows)) return [];
  const live = rows
    .filter(
      (r) =>
        typeof r?.key === "string" &&
        Number.isFinite(r.saved) &&
        r.saved <= now &&
        now - r.saved < catalogMaxAge,
    )
    .slice(0, 32);
  if (live.length !== rows.length) save(storage, live);
  return live;
}
function save(storage: Store, rows: Cached[]) {
  const next = rows.slice(0, 32);
  while (next.length && JSON.stringify(next).length > 256_000) next.pop();
  if (next.length) storage.setItem(catalogCacheName, JSON.stringify(next));
  else storage.removeItem(catalogCacheName);
}

export async function pageCache({ ownerId, kind, term, page }: Scope, storage?: Store) {
  try {
    const store = storage ?? window.localStorage;
    const key =
      (await digest(ownerId)) +
      "." +
      (await digest(
        JSON.stringify([
          ownerId,
          kind,
          term.provider,
          term.byId,
          term.byId ? term.q : term.q.normalize("NFKC").toLowerCase(),
          page,
        ]),
      ));
    return {
      get() {
        try {
          const hit = load(store, Date.now()).find((r) => r.key === key);
          if (!hit) return;
          const page = publicBookPage(hit.page, term.provider, kind);
          const result = page.items[0]?.seed;
          if (
            term.byId &&
            (page.items.length !== 1 ||
              (term.provider === "bangumi" ? String(result.bangumiId) : result.neodbId) !== term.q)
          )
            return;
          return { saved: hit.saved, page };
        } catch {
          /* A damaged cache does not block live search. */
        }
      },
      put(value: BookPage | null) {
        try {
          const now = Date.now();
          const next = load(store, now).filter((r) => r.key !== key);
          if (value?.items.length)
            next.unshift({ key, saved: now, page: publicBookPage(value, term.provider, kind) });
          save(store, next);
          return true;
        } catch {
          /* Quota or storage restrictions are non-fatal. */
          return false;
        }
      },
    };
  } catch {
    return null;
  }
}

export async function clearCatalog(ownerId: string, storage?: Store) {
  const store = storage ?? window.localStorage;
  const prefix = (await digest(ownerId)) + ".";
  save(
    store,
    load(store, Date.now()).filter((r) => !r.key.startsWith(prefix)),
  );
}
