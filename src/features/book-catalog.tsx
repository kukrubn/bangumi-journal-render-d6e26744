"use client";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, BookOpen, ExternalLink, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/dialog";
import { AppError } from "@/lib/domain/library";
import { message } from "@/lib/client";
import type { ReadingKind } from "@/lib/domain/reading";
import {
  lookupTerm,
  readingLink,
  type BookSeed,
  type BookPage,
  type BookHit,
  type BookProvider,
} from "@/lib/domain/book-catalog";
import "./book-catalog.css";

const providers = { bangumi: "Bangumi", neodb: "NeoDB" } as const;
type Lookup = ReturnType<typeof lookupTerm>;
async function query(
  kind: ReadingKind,
  term: Lookup,
  page: number,
  signal: AbortSignal,
): Promise<BookPage> {
  const params = new URLSearchParams({
    kind,
    provider: term.provider,
    q: term.q,
    page: String(page),
  });
  if (!term.byId) params.set("title", "1");
  const res = await fetch("/api/guest/catalog/books?" + params, {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    redirect: "error",
    signal,
    cache: "no-store",
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !Array.isArray(data?.items))
    throw new AppError(res.status, data?.error || "图书资料暂不可用，请稍后重试");
  return data;
}

function Thumbnail({ url }: { url?: string | null }) {
  const [failed, fail] = useState(false);
  return (
    <span className="bc-thumbnail" aria-hidden="true">
      {url && !failed ? (
        <img
          src={url}
          alt=""
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => fail(true)}
        />
      ) : (
        <BookOpen size={23} />
      )}
    </span>
  );
}

export function BookCatalog({
  kind,
  onChoose,
  onClose,
}: {
  kind: ReadingKind;
  onChoose: (seed: BookSeed) => void;
  onClose: () => void;
}) {
  const [provider, setProvider] = useState<BookProvider>("bangumi");
  const [text, setText] = useState("");
  const [error, fail] = useState("");
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<(BookPage & { term: Lookup; page: number }) | null>(null);
  const [fallback, setFallback] = useState<BookSeed | null>(null);
  const pending = useRef<AbortController | null>(null);
  const noun = kind === "manga" ? "漫画" : "小说";
  const unit = kind === "manga" ? "话" : "章";
  const bookmark = readingLink(text, kind);
  useEffect(() => () => pending.current?.abort(), []);
  function reset() {
    pending.current?.abort();
    fail("");
    setFallback(null);
    setBusy(false);
    setResults(null);
  }
  async function search(more = false, asTitle = false) {
    if (bookmark) {
      onChoose(bookmark);
      return;
    }
    const prev = more ? results : null;
    if (!prev) reset();
    const ctrl = new AbortController();
    pending.current = ctrl;
    fail("");
    setFallback(null);
    setBusy(true);
    try {
      const term = prev?.term ?? lookupTerm(text, provider, asTitle);
      setProvider(term.provider);
      const page = (prev?.page ?? 0) + 1;
      const data = await query(kind, term, page, ctrl.signal);
      const hits = new Map([...(prev?.items ?? []), ...data.items].map((hit) => [hit.url, hit]));
      if (!ctrl.signal.aborted) setResults({ ...data, term, page, items: [...hits.values()] });
    } catch (e) {
      if (!ctrl.signal.aborted) fail(message(e));
    } finally {
      if (!ctrl.signal.aborted) setBusy(false);
    }
  }
  async function choose(hit: BookHit) {
    // Bangumi search cards can omit the series status and some credits.
    if (!hit.seed.bangumiId || results?.term.byId) {
      onChoose(hit.seed);
      return;
    }
    const ctrl = new AbortController();
    pending.current = ctrl;
    fail("");
    setFallback(null);
    setBusy(true);
    try {
      const data = await query(kind, lookupTerm(hit.url, "bangumi"), 1, ctrl.signal);
      if (!ctrl.signal.aborted) onChoose(data.items[0].seed);
    } catch (e) {
      if (!ctrl.signal.aborted) {
        fail(message(e));
        if (!(e instanceof AppError) || e.status >= 500 || e.status === 429) setFallback(hit.seed);
      }
    } finally {
      if (!ctrl.signal.aborted) setBusy(false);
    }
  }
  return (
    <Modal title={"查找" + noun} initialFocusId="bc-term" onClose={onClose} wide>
      <div className="modal-body book-catalog">
        <div className="bc-sources" role="group" aria-label="图书来源">
          {(["bangumi", "neodb"] as const).map((key) => (
            <button
              type="button"
              key={key}
              aria-pressed={key === provider}
              onClick={() => {
                reset();
                setProvider(key);
              }}
            >
              {providers[key]}
            </button>
          ))}
        </div>
        <form
          className="bc-form"
          onSubmit={(e) => {
            e.preventDefault();
            void search();
          }}
        >
          <Input
            id="bc-term"
            type="search"
            aria-label="书名、ID 或链接"
            autoComplete="off"
            maxLength={2048}
            placeholder={
              provider === "bangumi" ? "书名、条目 ID 或链接" : "书名、ISBN 或 NeoDB 链接"
            }
            value={text}
            onChange={(e) => {
              reset();
              setText(e.target.value);
            }}
          />
          <button type="submit" className="btn primary" disabled={!text.trim() || busy}>
            {bookmark ? (
              <>
                <ArrowRight size={16} />
                补录
              </>
            ) : (
              <>
                <Search size={16} />
                搜索
              </>
            )}
          </button>
        </form>
        {bookmark ? (
          <p className="bc-hint">已识别阅读地址，点「补录」填写书名和进度。只保存作品链接。</p>
        ) : (
          <p className="bc-hint">
            {provider === "bangumi"
              ? "按整部作品追更时，优先选择系列。纯数字默认为条目 ID。"
              : "使用 NeoDB 公开图书 API。请核对书籍类型、版本和作者，来源链接可在下方打开。"}
          </p>
        )}
        {provider === "bangumi" && /^\d+$/.test(text.trim()) && (
          <button
            type="button"
            className="text-button"
            disabled={busy}
            onClick={() => void search(false, true)}
          >
            把数字作为书名搜索
          </button>
        )}
        {!results && !bookmark && !busy && !error && (
          <div className="bc-tip">
            <BookOpen size={20} />
            <div>
              <strong>也可以从阅读链接开始</strong>
              <p>
                {kind === "novel"
                  ? "粘贴起点、晋江、Kakuyomu 或小説家になろう的作品链接，也可输入 N 码。"
                  : "粘贴哔哩哔哩漫画或 Naver Webtoon 的作品链接。"}
              </p>
              <p>仅在本机提取链接，不读取正文。其他平台可手动添加。</p>
            </div>
          </div>
        )}
        {busy && (
          <p className="bc-hint" role="status">
            正在读取图书资料…
          </p>
        )}
        {error && (
          <div className="warn-line" role="alert">
            {error}
            {fallback && (
              <button className="text-button" type="button" onClick={() => onChoose(fallback)}>
                使用现有资料填写《{fallback.title}》
              </button>
            )}
          </div>
        )}
        {results && (
          <>
            <p className="bc-hint" role="status">
              {results.items.length
                ? "找到 " + results.items.length + " 个候选条目，点选后可继续编辑。"
                : "暂无匹配的" +
                  noun +
                  "。" +
                  (results.more ? "试试加载下一页。" : "可更换来源或手动添加。")}
            </p>
            {results.fallback && (
              <p className="bc-hint">
                Bangumi 主搜索暂不可用。备用搜索只展示前几项中已核实类别的作品，也可以直接输入条目
                ID。
              </p>
            )}
            <ul className="bc-results">
              {results.items.map((hit) => {
                const book = hit.seed;
                const meta = [
                  book.author,
                  book.totalVolumes ? book.totalVolumes + " 卷" : null,
                  book.totalChapters ? book.totalChapters + " " + unit : null,
                ]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <li key={hit.url}>
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={"选择 " + book.title}
                      onClick={() => void choose(hit)}
                    >
                      <Thumbnail url={book.cover} />
                      <span className="bc-info">
                        <small>
                          {hit.label}
                          {book.bangumiId ? " · #" + book.bangumiId : ""}
                        </small>
                        <strong>{book.title}</strong>
                        {book.original && <span>{book.original}</span>}
                        {meta && <span>{meta}</span>}
                      </span>
                    </button>
                    <a
                      className="icon-btn"
                      aria-label={"打开来源 " + book.title}
                      title={"在 " + providers[provider] + " 中打开"}
                      href={hit.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <ExternalLink size={16} />
                    </a>
                  </li>
                );
              })}
            </ul>
            {results.more && (
              <button
                type="button"
                className="btn neutral"
                disabled={busy}
                onClick={() => void search(true)}
              >
                加载下一页
              </button>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
