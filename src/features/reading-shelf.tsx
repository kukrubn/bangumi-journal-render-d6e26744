"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  BookMarked,
  BookOpen,
  BookPlus,
  BookText,
  Bookmark,
  Check,
  ChevronDown,
  Clock3,
  LibraryBig,
  NotebookPen,
  Pencil,
  PanelsTopLeft,
  Search,
  SlidersHorizontal,
  Star,
  Tv,
  X,
} from "lucide-react";
import { title, type Entry } from "@/lib/domain/library";
import { newBook, type Book, type ReadingKind } from "@/lib/domain/reading";
import { BookCatalog } from "./book-catalog";
import {
  ReadingEditor,
  ReadingFinish,
  ReadingNotes,
  ReadingProgress,
  ReadLink,
  formats,
  formatsFor,
  locationOf,
  publications,
  statuses,
  unitOf,
} from "./reading-editor";
import { WindowedGrid } from "./windowed-grid";
import "./reading-shelf.css";

type ShelfProps = {
  kind: ReadingKind;
  books: Book[];
  anime: Entry[];
  save: (next: Book, logProgress?: boolean) => Promise<void>;
  remove: (book: Book) => Promise<void>;
  busy: boolean;
  disabled: boolean;
};
type PanelType = "edit" | "progress" | "notes" | "create" | "finish";
type Panel = { type: "catalog" } | { type: PanelType; book: Book };
type Actions = {
  locked: boolean;
  open: (type: PanelType, book: Book) => void;
  step: (book: Book, unit: "chapter" | "volume") => void;
};
const readingCount = (book: Book) => {
  const latest =
    book.publication === "finished"
      ? (book.totalChapters ?? book.latestChapter)
      : book.latestChapter;
  return latest === null ? null : Math.max(0, Math.round((latest - book.chapter) * 100) / 100);
};
const unitsLeft = (book: Book) => {
  const count = readingCount(book);
  return count === null
    ? ""
    : count
      ? "攒了 " + count + " " + unitOf(book)
      : book.chapter
        ? "已追平"
        : "暂未更新";
};

function ReadingCover({ book }: { book: Book }) {
  const [failed, fail] = useState<string | null>(null);
  const manga = book.kind === "manga";
  return (
    <span aria-hidden="true" className="reading-cover">
      {book.cover && book.cover !== failed ? (
        <img
          src={book.cover}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => fail(book.cover)}
        />
      ) : (
        <span className="reading-jacket">
          {manga ? <PanelsTopLeft size={28} /> : <BookOpen size={28} />}
          <b>{Array.from(book.title).slice(0, 10).join("")}</b>
        </span>
      )}
    </span>
  );
}

function ContinueReading({ book, open }: { book: Book; open: Actions["open"] }) {
  return (
    <section className="reading-resume" aria-label="继续阅读">
      <ReadingCover book={book} />
      <div className="reading-last">
        <small>
          <Bookmark size={14} fill="currentColor" />
          接着读
        </small>
        <h3>{book.title}</h3>
        <p>
          {locationOf(book) || "从头开始"}
          {unitsLeft(book) && " · " + unitsLeft(book)}
        </p>
      </div>
      <div className="reading-session">
        {book.url ? (
          <ReadLink book={book} />
        ) : (
          <button className="reading-link" onClick={() => open("edit", book)}>
            绑定阅读链接
          </button>
        )}
        <button className="btn small primary" onClick={() => open("progress", book)}>
          <Clock3 size={16} />
          记进度
        </button>
      </div>
    </section>
  );
}

function ReadingCard({ book, linked, actions }: { book: Book; linked?: Entry; actions: Actions }) {
  const { open, locked, step } = actions;
  const unit = unitOf(book);
  const remain = readingCount(book);
  const atChapters = book.chapter >= (book.totalChapters ?? 10000000);
  const atVolumes = book.volume >= (book.totalVolumes ?? 10000000);
  const progress = book.totalChapters
    ? ([book.chapter, book.totalChapters, unit] as const)
    : book.totalVolumes
      ? ([book.volume, book.totalVolumes, "卷"] as const)
      : null;
  return (
    <article className="entry-card reading-card" aria-label={book.title}>
      <div className="reading-card-info">
        <ReadingCover book={book} />
        <div className="reading-summary">
          <div className="reading-card-label">
            <span>{statuses[book.status]}</span>
            {book.rating !== null && (
              <small>
                <Star size={13} fill="currentColor" />
                {book.rating}
              </small>
            )}
            <button
              className="icon-btn"
              aria-label={"编辑 " + book.title}
              onClick={() => open("edit", book)}
            >
              <Pencil size={16} />
            </button>
          </div>
          <h3>
            <button type="button" title={book.title} onClick={() => open("progress", book)}>
              {book.title}
            </button>
          </h3>
          <p className="reading-byline">
            {[
              formats[book.format],
              book.publication === "unknown" ? null : publications[book.publication],
              book.author ?? book.artist,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {!!book.tags.length && (
            <div className="reading-keywords">
              {book.tags.slice(0, 2).map((t) => (
                <span key={t}>{t}</span>
              ))}
            </div>
          )}
        </div>
      </div>
      {linked && (
        <div className="reading-linked">
          <Tv size={14} />
          <span>{title(linked)}</span>已看 {linked.watched_episodes} 集
        </div>
      )}
      <div className="reading-count">
        <button
          onClick={() => open("progress", book)}
          aria-label={"记进度 " + book.title}
          title="修改阅读位置、记录时间"
        >
          <span>
            {book.chapter}
            {book.totalChapters !== null && " / " + book.totalChapters} {unit}
          </span>
          <span>
            {book.volume}
            {book.totalVolumes !== null && " / " + book.totalVolumes} 卷
          </span>
          <ChevronDown size={14} />
        </button>
        {remain !== null && book.status !== "completed" && <small>{unitsLeft(book)}</small>}
      </div>
      {progress && (
        <progress
          aria-label={book.title + " 阅读进度（" + progress[2] + "）"}
          value={progress[0]}
          max={progress[1]}
        />
      )}
      <div className="reading-card-bar">
        <button
          aria-label={"笔记 " + book.title}
          className="reading-link"
          onClick={() => open("notes", book)}
        >
          <NotebookPen size={16} />
          {book.notes.length || "笔记"}
        </button>
        <ReadLink book={book} />
        <div className="reading-increments">
          <button
            className="btn small neutral"
            aria-label={book.title + " +1卷"}
            disabled={locked || atVolumes}
            onClick={() => step(book, "volume")}
          >
            +1卷
          </button>
          <button
            className="btn small primary"
            aria-label={book.title + " +1" + unit}
            disabled={locked || atChapters}
            onClick={() => step(book, "chapter")}
          >
            +1{unit}
          </button>
        </div>
      </div>
    </article>
  );
}

function ReadingCollection({
  kind,
  books,
  anime,
  actions,
}: {
  kind: ReadingKind;
  books: Book[];
  anime: Entry[];
  actions: Actions;
}) {
  const [status, setStatus] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("recent");
  const [format, setFormat] = useState("");
  const [publication, setPublication] = useState("");
  const [tag, setTag] = useState("");
  const [filters, setFilters] = useState(false);
  const tags = useMemo(
    () =>
      Array.from(new Set(books.flatMap((b) => b.tags))).sort((a, b) => a.localeCompare(b, "zh")),
    [books],
  );
  const linked = useMemo(() => new Map(anime.map((e) => [e.id, e])), [anime]);
  const tagFilter = tags.includes(tag) ? tag : "";
  const filterCount = [format, publication, tagFilter].filter(Boolean).length;
  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return books
      .filter(
        (book) =>
          (!status || book.status === status) &&
          (!format || book.format === format) &&
          (!publication || book.publication === publication) &&
          (!tagFilter || book.tags.includes(tagFilter)) &&
          (!q ||
            [book.title, book.original, book.author, book.artist, ...book.tags].some((v) =>
              v?.toLowerCase().includes(q),
            )),
      )
      .sort((a, b) => {
        if (sort === "title") return a.title.localeCompare(b.title, "zh");
        if (sort === "added") return b.createdAt.localeCompare(a.createdAt);
        if (sort === "rating") return (b.rating ?? 0) - (a.rating ?? 0);
        if (sort === "unread") return (readingCount(b) ?? -1) - (readingCount(a) ?? -1);
        return b.updatedAt.localeCompare(a.updatedAt);
      });
  }, [books, status, format, publication, tagFilter, sort, query]);
  function reset() {
    setFormat("");
    setStatus("");
    setPublication("");
    setTag("");
    setQuery("");
  }
  return (
    <>
      <div className="reading-status" role="group" aria-label="阅读状态">
        {Object.entries({ "": "全部", ...statuses }).map(([v, n]) => (
          <button key={v} aria-pressed={status === v} onClick={() => setStatus(v)}>
            {n}
            <small>{v ? books.filter((b) => b.status === v).length : books.length}</small>
          </button>
        ))}
      </div>
      <div className="reading-search">
        <div className="search-box">
          <Search size={17} />
          <input
            type="search"
            placeholder="书名、作者、标签"
            aria-label="搜索书架"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <select aria-label="书架排序" value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="recent">最近更新</option>
          <option value="added">最近收藏</option>
          <option value="rating">评分优先</option>
          <option value="unread">积攒最多</option>
          <option value="title">按书名</option>
        </select>
        <button
          className="btn small neutral"
          aria-expanded={filters}
          onClick={() => setFilters(!filters)}
        >
          <SlidersHorizontal size={16} />
          筛选{filterCount || ""}
        </button>
      </div>
      {filters && (
        <div className="reading-filters">
          <select aria-label="筛选分类" value={format} onChange={(e) => setFormat(e.target.value)}>
            <option value="">全部分类</option>
            {formatsFor(kind).map(([v, n]) => (
              <option key={v} value={v}>
                {n}
              </option>
            ))}
          </select>
          <select
            aria-label="筛选出版状态"
            value={publication}
            onChange={(e) => setPublication(e.target.value)}
          >
            <option value="">全部出版状态</option>
            {Object.entries(publications).map(([v, n]) => (
              <option key={v} value={v}>
                {n}
              </option>
            ))}
          </select>
          <select aria-label="筛选标签" value={tagFilter} onChange={(e) => setTag(e.target.value)}>
            <option value="">全部标签</option>
            {tags.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
          <button className="text-button" onClick={reset}>
            清除筛选
          </button>
        </div>
      )}
      {list.length ? (
        <div className="reading-grid">
          <WindowedGrid count={list.length}>
            {(i) => (
              <ReadingCard
                key={list[i].id}
                book={list[i]}
                linked={linked.get(list[i].animeId ?? "")}
                actions={actions}
              />
            )}
          </WindowedGrid>
        </div>
      ) : (
        <div className="empty">
          <Search size={24} />
          <h3>没有匹配的作品</h3>
          <button className="text-button" onClick={reset}>
            重置搜索与筛选
          </button>
        </div>
      )}
    </>
  );
}

function reachedEnd(before: Book | undefined, next: Book) {
  if (next.status === "completed") return false;
  return (
    (next.chapter !== (before?.chapter ?? 0) && next.chapter === next.totalChapters) ||
    (next.volume !== (before?.volume ?? 0) &&
      next.volume === next.totalVolumes &&
      next.publication !== "ongoing" &&
      next.publication !== "hiatus")
  );
}

export function ReadingShelf({ kind, books, anime, save, remove, busy, disabled }: ShelfProps) {
  const [panel, setPanel] = useState<Panel | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const working = useRef(false);
  const locked = busy || disabled;
  const manga = kind === "manga";
  const recent = useMemo(
    () =>
      books
        .filter((b) => b.status === "reading")
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0],
    [books],
  );
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 2500);
    return () => clearTimeout(timer);
  }, [notice]);
  function change(next: Panel | null) {
    setPanel(next);
    setError("");
    setNotice("");
  }
  function open(type: PanelType, book: Book) {
    change({ type, book });
  }
  function close() {
    change(null);
  }
  async function run(job: () => Promise<void>) {
    if (working.current || locked) return;
    working.current = true;
    setError("");
    try {
      await job();
    } catch (e) {
      setError(e instanceof Error ? e.message : "未能保存，请稍后重试");
    } finally {
      working.current = false;
    }
  }
  async function commit(book: Book, logProgress = false) {
    await run(async () => {
      const original = books.find((b) => b.id === book.id);
      await save(book, logProgress);
      if (reachedEnd(original, book)) {
        open("finish", book);
      } else {
        close();
        setNotice(
          panel?.type === "notes"
            ? "笔记已更新"
            : !original
              ? "已加入书架"
              : logProgress && locationOf(book)
                ? "已记录到" + locationOf(book)
                : "已保存",
        );
      }
    });
  }
  function step(book: Book, unit: "chapter" | "volume") {
    const maximum = unit === "chapter" ? book.totalChapters : book.totalVolumes;
    const amount = Math.round((book[unit] + 1) * 100) / 100;
    const current = Math.min(amount, maximum ?? 10000000);
    if (current <= book[unit]) return;
    void commit(
      { ...book, [unit]: current, status: book.status === "completed" ? "completed" : "reading" },
      true,
    );
  }
  function erase(book: Book) {
    void run(async () => {
      await remove(book);
      close();
      setNotice("已从书架删除");
    });
  }
  const active = panel && panel.type !== "catalog" ? panel.book : null;
  const common = { error, busy, disabled, close, commit };
  const finish = panel?.type === "finish" ? books.find((b) => b.id === panel.book.id) : undefined;
  const controls = (
    <div className="reading-actions">
      <button className="btn primary" disabled={locked} onClick={() => change({ type: "catalog" })}>
        <Search size={16} />
        搜索导入
      </button>
      <button
        className="btn neutral"
        disabled={locked}
        onClick={() => open("create", newBook(kind))}
      >
        <BookPlus size={16} />
        手动添加
      </button>
    </div>
  );
  return (
    <section
      className={"reading-shelf reading-" + kind}
      aria-label={manga ? "漫画书架" : "小说书架"}
    >
      {disabled && !busy && <p className="warn-line">当前书架只读，请检查网络或同步状态。</p>}
      {error && !active && (
        <p role="alert" className="warn-line">
          {error}
          <button className="icon-btn" aria-label="关闭提示" onClick={() => setError("")}>
            <X size={17} />
          </button>
        </p>
      )}
      {books.length ? (
        <>
          <header className="reading-heading">
            <h2>
              <LibraryBig size={21} />
              我的书架 <small>{books.length}</small>
            </h2>
            {controls}
          </header>
          {recent && <ContinueReading book={recent} open={open} />}
          <ReadingCollection
            key={kind}
            {...{ kind, books, anime }}
            actions={{ open, locked, step }}
          />
        </>
      ) : (
        <div className="reading-empty">
          <div className="reading-books" aria-hidden="true">
            <BookText />
            <BookMarked />
            <BookOpen />
          </div>
          <h2>{manga ? "从第一话开始" : "给第一本书夹上书签"}</h2>
          <p>
            {manga
              ? "收藏日漫、国漫与韩漫，记下读到的每一话。"
              : "把轻小说、中日网文放进书房，随手记下阅读进度和摘录。"}
          </p>
          {controls}
        </div>
      )}
      {panel?.type === "catalog" && (
        <BookCatalog
          kind={kind}
          onClose={close}
          onChoose={(seed) => {
            const duplicate = books.find((b) =>
              seed.bangumiId ? b.bangumiId === seed.bangumiId : !!seed.url && b.url === seed.url,
            );
            if (duplicate) {
              open("edit", duplicate);
              setError("书架已有这部作品，已打开原记录。");
            } else open("create", { ...newBook(kind), ...seed });
          }}
        />
      )}
      {(panel?.type === "edit" || panel?.type === "create") && (
        <ReadingEditor
          {...common}
          anime={anime}
          book={panel.book}
          create={panel.type === "create"}
          erase={() => erase(panel.book)}
        />
      )}
      {panel?.type === "progress" && (
        <ReadingProgress
          {...common}
          book={panel.book}
          anime={anime.find((e) => e.id === panel.book.animeId)}
        />
      )}
      {panel?.type === "notes" && <ReadingNotes {...common} book={panel.book} />}
      {panel?.type === "finish" && (
        <ReadingFinish
          {...common}
          book={finish ?? panel.book}
          commit={(book) => {
            if (
              !finish ||
              finish.chapter !== panel.book.chapter ||
              finish.volume !== panel.book.volume ||
              finish.totalChapters !== panel.book.totalChapters ||
              finish.totalVolumes !== panel.book.totalVolumes ||
              finish.rating !== panel.book.rating ||
              finish.status !== panel.book.status
            ) {
              setError("这条记录已更改，请关闭后确认最新内容。");
              return;
            }
            void commit(book);
          }}
        />
      )}
      {notice && (
        <div className="toast" role="status">
          <Check size={16} />
          {notice}
        </div>
      )}
    </section>
  );
}
