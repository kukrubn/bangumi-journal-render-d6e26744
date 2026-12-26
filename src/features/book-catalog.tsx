"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, BookOpen, ExternalLink, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/dialog";
import { AppError } from "@/lib/domain/library";
import { message } from "@/lib/client";
import type { ReadingKind } from "@/lib/domain/reading";
import {
  readingLink,
  type BookSeed,
  type BookPage,
  type BookHit,
  type BookProvider,
} from "@/lib/domain/book-catalog";
import {
  catalogTerms,
  groupHits,
  providerName,
  type CatalogTerm,
  type SourceMode,
} from "@/lib/domain/catalog-selection";
import { pageCache, clearCatalog } from "@/lib/domain/catalog-cache";
import { queryBooks } from "./catalog-request";
import "./book-catalog.css";

type Slice = BookPage & { saved?: number };
type Lane = { term: CatalogTerm; page: number; pages: Slice[]; loading: boolean; issue?: string };
type Lanes = Partial<Record<BookProvider, Lane>>;
const hits = (lane?: Lane) => lane?.pages.flatMap((p) => p.items) ?? [];
const stamp = (t: number) =>
  new Date(t).toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
const origin = (hit: BookHit) => (hit.seed.bangumiId ? "bangumi" : "neodb");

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

function Choice({
  hits,
  choose,
  unit,
  disabled,
}: {
  hits: BookHit[];
  choose: (hit: BookHit) => void;
  unit: string;
  disabled: boolean;
}) {
  const [selected, setSelected] = useState("");
  const hit = hits.find((h) => h.url === selected) ?? hits[0];
  const book = hit.seed;
  const meta = [
    book.author,
    book.totalVolumes ? book.totalVolumes + " 卷" : null,
    book.totalChapters ? book.totalChapters + " " + unit : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <li>
      {hits.length > 1 && (
        <div className="bc-switch" role="group" aria-label={"选择《" + book.title + "》的资料来源"}>
          <span>两处收录</span>
          {hits.map((item) => {
            const name = providerName[origin(item)];
            return (
              <button
                type="button"
                key={item.url}
                aria-pressed={hit === item}
                aria-label={"使用 " + name + " 资料"}
                disabled={disabled}
                onClick={() => setSelected(item.url)}
              >
                {name}
              </button>
            );
          })}
        </div>
      )}
      <div className="bc-row">
        <button
          type="button"
          disabled={disabled}
          aria-label={"选择 " + book.title}
          onClick={() => choose(hit)}
        >
          <Thumbnail key={book.cover} url={book.cover} />
          <span className="bc-info">
            <small>
              {providerName[origin(hit)]} · {hit.label}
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
          title={"在 " + providerName[origin(hit)] + " 中打开"}
          href={hit.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          <ExternalLink size={16} />
        </a>
      </div>
    </li>
  );
}

export function BookCatalog({
  kind,
  ownerId,
  onChoose,
  onClose,
}: {
  kind: ReadingKind;
  ownerId: string;
  onChoose: (seed: BookSeed) => void;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<SourceMode>("bangumi");
  const [text, setText] = useState("");
  const [error, fail] = useState("");
  const [lanes, setLanes] = useState<Lanes>({});
  const [choosing, setChoosing] = useState(false);
  const [fallback, setFallback] = useState<BookSeed | null>(null);
  const [notice, setNotice] = useState("");
  const pending = useRef(new Map<string, AbortController>());
  const noun = kind === "manga" ? "漫画" : "小说";
  const bookmark = readingLink(text, kind);
  const results = useMemo(() => groupHits(hits(lanes.bangumi), hits(lanes.neodb)), [lanes]);
  const sources = Object.values(lanes);
  const busy = choosing || sources.some((l) => l.loading);
  useEffect(() => {
    const requests = pending.current;
    return () => requests.forEach((ctrl) => ctrl.abort());
  }, []);
  function begin(key: string) {
    pending.current.get(key)?.abort();
    const ctrl = new AbortController();
    pending.current.set(key, ctrl);
    return ctrl.signal;
  }
  function reset() {
    pending.current.forEach((ctrl) => ctrl.abort());
    pending.current.clear();
    setLanes({});
    setChoosing(false);
    setFallback(null);
    setNotice("");
    fail("");
  }
  async function load(term: CatalogTerm, page = 1, previous: Slice[] = []) {
    const signal = begin(term.provider);
    const prior = previous.slice(0, page - 1);
    function show(pages: Slice[], loading: boolean, issue?: string) {
      if (!signal.aborted)
        setLanes((old) => ({ ...old, [term.provider]: { term, page, pages, loading, issue } }));
    }
    show(prior, true);
    const cache = await pageCache({ ownerId, kind, term, page });
    if (signal.aborted) return;
    const cached = cache?.get();
    const available = cached ? [...prior, { ...cached.page, saved: cached.saved }] : prior;
    if (!navigator.onLine) {
      show(available, false, cached ? "离线" : "离线，本机没有此页缓存");
      return;
    }
    if (cached) show(available, true);
    try {
      const result = await queryBooks(kind, term, page, signal);
      if (signal.aborted) return;
      if (!cache?.put(result)) setNotice("本机暂时无法缓存，仍可在线查询。");
      show([...prior, result], false);
    } catch (e) {
      if (signal.aborted) return;
      const invalid =
        e instanceof AppError && e.status >= 400 && e.status < 500 && e.status !== 429;
      if (invalid) cache?.put(null);
      show(invalid ? prior : available, false, message(e));
    }
  }
  function search(asTitle = false) {
    if (bookmark) return onChoose(bookmark);
    reset();
    try {
      const terms = catalogTerms(text, mode, asTitle);
      if (terms.length === 1 && terms[0].byId) setMode(terms[0].provider);
      for (const term of terms) void load(term);
    } catch (e) {
      fail(message(e));
    }
  }
  async function choose(hit: BookHit) {
    const id = hit.seed.bangumiId;
    if (!id || lanes.bangumi?.term.byId) return onChoose(hit.seed);
    const signal = begin("detail");
    setChoosing(true);
    fail("");
    setFallback(null);
    const term: CatalogTerm = { provider: "bangumi", byId: true, q: String(id) };
    const cache = await pageCache({ ownerId, kind, term, page: 1 });
    if (signal.aborted) return;
    const stored = cache?.get()?.page.items[0];
    const existing = stored?.url === hit.url ? stored.seed : hit.seed;
    try {
      if (!navigator.onLine) return onChoose(hit.seed);
      const result = await queryBooks(kind, term, 1, signal);
      if (signal.aborted) return;
      cache?.put(result);
      onChoose(result.items[0].seed);
    } catch (e) {
      if (signal.aborted) return;
      fail(message(e));
      if (!(e instanceof AppError) || e.status >= 500 || e.status === 429) setFallback(existing);
      else cache?.put(null);
    } finally {
      if (!signal.aborted) setChoosing(false);
    }
  }
  return (
    <Modal title={"查找" + noun} initialFocusId="bc-term" onClose={onClose} wide>
      <div className="modal-body book-catalog">
        <div className="bc-sources" role="group" aria-label="图书来源">
          {(["both", "bangumi", "neodb"] as const).map((key) => (
            <button
              type="button"
              key={key}
              aria-pressed={key === mode}
              onClick={() => {
                reset();
                setMode(key);
              }}
            >
              {providerName[key]}
            </button>
          ))}
        </div>
        <form
          className="bc-form"
          onSubmit={(e) => {
            e.preventDefault();
            search();
          }}
        >
          <Input
            id="bc-term"
            type="search"
            aria-label="书名、ID 或链接"
            autoComplete="off"
            maxLength={2048}
            placeholder={mode === "neodb" ? "书名、ISBN 或 NeoDB 链接" : "书名、条目 ID 或链接"}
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
        <p className="bc-hint">
          {bookmark
            ? "已识别阅读地址，点「补录」填写书名和进度。只在本机提取作品链接。"
            : mode === "both"
              ? "书名会同时查询两个目录。疑似同一作品并排保留来源，可切换核对后选用。"
              : mode === "bangumi"
                ? "按整部作品追更时优先选择系列。纯数字默认按条目 ID 查找。"
                : "使用 NeoDB 公开图书 API。请核对类别、版本和作者。"}
        </p>
        {!bookmark && mode !== "neodb" && /^\d+$/.test(text.trim()) && (
          <button
            type="button"
            className="text-button"
            disabled={busy}
            onClick={() => search(true)}
          >
            把数字作为书名搜索
          </button>
        )}
        {!sources.length && !bookmark && !error && (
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
        {sources.length > 0 && (
          <div className="bc-statuses" aria-live="polite">
            {sources.map((lane) => {
              const name = providerName[lane.term.provider];
              const saved = lane.pages.find((p) => p.saved)?.saved;
              return (
                <div className="bc-status" key={name}>
                  <div>
                    <strong>{name}</strong> · {hits(lane).length} 条
                    {saved && <span> · 本机缓存 {stamp(saved)}</span>}
                    {lane.loading && <span> · {saved ? "正在更新" : "搜索中"}…</span>}
                    {lane.issue && <span> · {lane.issue}</span>}
                  </div>
                  {lane.issue && (
                    <button
                      className="text-button"
                      type="button"
                      disabled={choosing}
                      onClick={() => void load(lane.term, lane.page, lane.pages)}
                    >
                      重试 {name}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {lanes.bangumi?.pages.some((p) => p.fallback) && (
          <p className="bc-hint">
            Bangumi 主搜索暂不可用。备用搜索只展示前几项中已核实类别的作品，也可以直接输入条目 ID。
          </p>
        )}
        {choosing && (
          <p className="bc-hint" role="status">
            正在核对条目详情…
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
        {results.length > 0 ? (
          <>
            <p className="bc-hint">找到 {results.length} 个候选条目，点选后可继续编辑。</p>
            <ul className="bc-results">
              {results.map((group) => (
                <Choice
                  hits={group}
                  choose={choose}
                  key={group[0].url}
                  disabled={choosing}
                  unit={kind === "manga" ? "话" : "章"}
                />
              ))}
            </ul>
          </>
        ) : (
          sources.length > 0 &&
          !busy &&
          !sources.every((l) => l.issue) && (
            <p className="bc-hint">暂无匹配的{noun}。可加载下一页、更换来源或手动添加。</p>
          )
        )}
        {sources.map(
          (lane) =>
            lane.pages.length === lane.page &&
            !lane.loading &&
            lane.pages.at(-1)?.more && (
              <button
                key={lane.term.provider}
                type="button"
                className="btn neutral"
                disabled={choosing}
                onClick={() => void load(lane.term, lane.page + 1, lane.pages)}
              >
                加载{sources.length > 1 ? " " + providerName[lane.term.provider] + " " : ""}下一页
              </button>
            ),
        )}
        <div className="bc-privacy">
          <span role="status">{notice || "本机保留最近 7 天的目录结果，离线可查。"}</span>
          <button
            type="button"
            className="text-button"
            disabled={busy}
            onClick={async () => {
              reset();
              try {
                await clearCatalog(ownerId);
                setNotice("已清除本机的目录缓存");
              } catch {
                setNotice("当前浏览器无法访问缓存");
              }
            }}
          >
            清除缓存
          </button>
        </div>
      </div>
    </Modal>
  );
}
