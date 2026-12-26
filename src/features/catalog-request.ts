import { AppError } from "@/lib/domain/library";
import { publicBookPage, type BookPage } from "@/lib/domain/book-catalog";
import { providerName, type CatalogTerm } from "@/lib/domain/catalog-selection";
import type { ReadingKind } from "@/lib/domain/reading";

export async function queryBooks(
  kind: ReadingKind,
  term: CatalogTerm,
  page: number,
  signal: AbortSignal,
  refresh = false,
): Promise<BookPage> {
  const params = new URLSearchParams({
    kind,
    provider: term.provider,
    q: term.q,
    page: String(page),
  });
  if (!term.byId) params.set("title", "1");
  if (refresh && term.byId) params.set("refresh", "1");
  // Limit each provider separately. A slow source never blocks the other.
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal.addEventListener("abort", cancel, { once: true });
  const timer = window.setTimeout(
    cancel,
    term.provider === "bangumi" && !term.byId ? 32500 : 24000,
  );
  try {
    const res = await fetch("/api/guest/catalog/books?" + params, {
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "error",
      signal: controller.signal,
      cache: "no-store",
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new AppError(res.status, data?.error || "图书资料暂不可用，请稍后重试");
    const result = publicBookPage(data, term.provider, kind);
    if (term.byId) {
      const seed = result.items[0]?.seed;
      const id = term.provider === "bangumi" ? String(seed?.bangumiId) : seed?.neodbId;
      if (id !== term.q || result.items.length !== 1)
        throw new AppError(502, "目录返回了不同的条目，请稍后重试");
    }
    return result;
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError(
      502,
      providerName[term.provider] + (controller.signal.aborted ? " 查询超时" : " 暂时无法连接"),
    );
  } finally {
    window.clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
  }
}
