import "server-only";
import { AppError } from "@/lib/domain/library";
import {
  bangumiBook,
  neoBook,
  bookQuery,
  pageSize,
  type BookHit,
  type BookPage,
} from "@/lib/domain/book-catalog";
import { searchCatalog, upstream } from "./bangumi";

type Query = ReturnType<typeof bookQuery>;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const neoCache = new Map<string, { expires: number; result: Promise<BookPage> }>();
let nextNeoRequest = 0;

// Public NeoDB book metadata only. No user tokens, identities or reading
// history go to either catalogue. No URL from the caller is ever fetched.
async function fetchNeo(path: string): Promise<unknown> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const now = Date.now();
    const delay = Math.max(0, nextNeoRequest - now);
    if (delay > 2200)
      throw new AppError(429, "NeoDB 查询较多，请稍后重试", Math.ceil(delay / 1000));
    nextNeoRequest = now + delay + 1000;
    if (delay) await wait(delay);
    const res = await fetch("https://neodb.social/api/" + path, {
      headers: {
        Accept: "application/json",
        "User-Agent":
          "kukrubn/bangumi-journal/1.6.0 (https://github.com/kukrubn/bangumi-journal-render-d6e26744)",
      },
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(10000),
    }).catch(() => null);
    if (res?.ok) {
      if (!res.headers.get("content-type")?.includes("application/json")) break;
      try {
        return await res.json();
      } catch {
        break;
      }
    }
    if (res?.status === 404) throw new AppError(404, "NeoDB 中没有这本书，或条目不可见");
    if (res?.status === 429 || res?.headers.has("retry-after")) {
      const hint = res.headers.get("retry-after") || "";
      const seconds = /^\d+$/.test(hint) ? Number(hint) : (Date.parse(hint) - Date.now()) / 1000;
      const backoff = Math.max(1, Math.min(Math.ceil(seconds) || 10, 86400));
      nextNeoRequest = Math.max(nextNeoRequest, Date.now() + backoff * 1000);
      throw new AppError(429, "NeoDB 正在限流，请稍后重试", backoff);
    }
    if (res && res.status < 500 && res.status !== 408) break;
  }
  throw new AppError(502, "暂时无法获取 NeoDB 资料，请重试或手动添加");
}

function page(raw: unknown, query: Query): BookPage {
  const fromBangumi = query.provider === "bangumi";
  const extract = fromBangumi ? bangumiBook : neoBook;
  if (query.byId) {
    const hit = extract(raw, query.kind);
    if (!hit) throw new AppError(422, "该条目不属于所选类别或资料不完整，请检查后重试");
    if (
      (fromBangumi && hit.seed.bangumiId !== Number(query.q)) ||
      (!fromBangumi && hit.url !== "https://neodb.social/book/" + query.q)
    )
      throw new AppError(502, "目录返回了不同的条目，请稍后重试");
    return { items: [hit], more: false };
  }
  const result = raw as { data?: unknown[]; total?: number; pages?: number } | null;
  if (!Array.isArray(result?.data)) throw new AppError(502, "图书目录格式已变化，请稍后重试");
  const hits = new Map<string, BookHit>();
  for (const row of result.data.slice(0, pageSize)) {
    const hit = extract(row, query.kind);
    if (hit) hits.set(hit.url, hit);
  }
  const items = [...hits.values()];
  if (fromBangumi)
    items.sort((a, b) => Number(b.label.endsWith("系列")) - Number(a.label.endsWith("系列")));
  return {
    items,
    more:
      query.page < 20 &&
      (fromBangumi
        ? result.data.length === pageSize && query.page * pageSize < (result.total ?? Infinity)
        : query.page < (result.pages ?? 1)),
  };
}

export async function books(params: URLSearchParams): Promise<BookPage> {
  const query = bookQuery(params);
  if (query.provider === "bangumi") {
    if (query.byId)
      return page(
        await upstream(null, "/v0/subjects/" + query.q, query.refresh ? 0 : 6 * 3600000),
        query,
      );
    const result = await searchCatalog(null, 1, query.q, (query.page - 1) * pageSize, pageSize);
    return {
      ...page(result, query),
      more: query.page < 20 && result.nextOffset !== null,
      fallback: result.fallback,
    };
  }
  const path = query.byId
    ? "book/" + query.q
    : "catalog/search?" +
      new URLSearchParams({
        category: "book",
        query: query.q,
        page: String(query.page),
      });
  const key = query.kind + ":" + path;
  const hit = neoCache.get(key);
  if (!query.refresh && hit && hit.expires > Date.now()) return hit.result;
  const result = fetchNeo(path).then((raw) => page(raw, query));
  if (neoCache.size >= 48) neoCache.delete(neoCache.keys().next().value!);
  neoCache.set(key, { expires: Date.now() + 300000, result });
  try {
    return await result;
  } catch (error) {
    if (neoCache.get(key)?.result === result) neoCache.delete(key);
    throw error;
  }
}
