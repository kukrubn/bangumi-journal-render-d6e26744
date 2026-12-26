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
  BookCopy,
  CalendarDays,
  LayoutGrid,
  Sprout,
} from "lucide-react";
import { title, shanghaiDay, type Entry } from "@/lib/domain/library";
import { atmosphere, roomLights } from "@/lib/domain/room-signals";
import { newBook, type Book, type ReadingKind } from "@/lib/domain/reading";
import { BookCatalog } from "./book-catalog";
import { ProgressiveCover } from "./cover";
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
import {
  readingPlan,
  trackReleases,
  unreadChapters,
  type ReadingVolume,
} from "@/lib/domain/reading-extra";
import { PendingTimer, forgetTimer } from "./reading-timer";
import { ReadingCenter, PlanEditor, planTitle } from "./reading-center";
import { Bookcase, VolumeEditor, type VolumePanel } from "./reading-volumes";
import "./reading-shelf.css";
import "./reading-extras.css";

type ShelfProps = {
  ownerId: string;
  kind: ReadingKind;
  books: Book[];
  anime: Entry[];
  save: (next: Book, logProgress?: boolean) => Promise<void>;
  remove: (book: Book) => Promise<void>;
  busy: boolean;
  disabled: boolean;
};
type PanelType = "edit" | "progress" | "notes" | "create" | "finish" | "plan";
type Panel = VolumePanel | { type: "catalog" } | { type: PanelType; book: Book };
type Actions = {
  today: string;
  volumes: (book: Book, edit?: ReadingVolume, organize?: boolean) => void;
  locked: boolean;
  open: (type: PanelType, book: Book) => void;
  step: (book: Book, unit: "chapter" | "volume") => void;
};
const readingCount = unreadChapters;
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

function ReadingCover({ book, priority = false }: { book: Book; priority?: boolean }) {
  const cover = book.customCover ?? book.cover;
  const jacket = (
    <span className="reading-jacket">
      {book.kind === "manga" ? <PanelsTopLeft size={28} /> : <BookOpen size={28} />}
      <b>{Array.from(book.title).slice(0, 10).join("")}</b>
    </span>
  );
  return (
    <span aria-hidden="true" className="reading-cover">
      {cover ? (
        <ProgressiveCover key={cover} url={cover} alt="" fallback={jacket} priority={priority} />
      ) : (
        jacket
      )}
    </span>
  );
}

type ShelfLight = ReturnType<typeof atmosphere>["light"];
function ContinueReading({
  book,
  open,
  phase,
}: {
  book: Book;
  open: Actions["open"];
  phase: ShelfLight;
}) {
  const cover = book.customCover ?? book.cover;
  const last = book.extra?.lastReadAt;
  const when = last
    ? new Date(last).toLocaleString("zh-CN", {
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: "Asia/Shanghai",
      })
    : book.events.at(-1)?.day;
  const unit = unitOf(book);
  const extra = book.extra?.volumes.find((v) => v.status === "reading" && v.page > 0);
  const plan = readingPlan(book);
  const total = book.totalChapters ?? book.totalVolumes;
  const value = book.totalChapters ? book.chapter : book.volume;
  return (
    <section className="reading-resume" aria-label="继续阅读" data-phase={phase}>
      {book.kind === "novel" && (
        <>
          {cover && <img className="study-tone" src={cover} alt="" referrerPolicy="no-referrer" />}
          <div className="study-light" aria-hidden="true">
            <span />
            <i />
            <b />
          </div>
        </>
      )}
      <ReadingCover book={book} priority />
      <div className="reading-last">
        <small>
          <Bookmark size={14} fill="currentColor" />
          {book.kind === "novel"
            ? phase === "night"
              ? "夜读时光"
              : phase === "evening"
                ? "黄昏书房"
                : "今日阅读"
            : "接着读"}
        </small>
        <h3>{book.title}</h3>
        {book.author && <p className="study-author">{book.author}</p>}
        <p>
          {locationOf(book) || "从头开始"}
          {!plan.quiet && unitsLeft(book) && " · " + unitsLeft(book)}
        </p>
        {extra && (
          <p>
            {extra.label} · 第 {extra.page} 页
          </p>
        )}
        {total !== null && (
          <div className="study-progress">
            <progress
              aria-label={"当前阅读进度（" + (book.totalChapters ? unit : "卷") + "）"}
              value={value}
              max={total}
            />
            {Math.floor((value * 100) / total)}%
          </div>
        )}
        {when && <p className="study-history">上次阅读 · {when}</p>}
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
  const plan = readingPlan(book, actions.today);
  const remain = plan.quiet ? null : plan.unread;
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
      <div className="serial-card-actions">
        <button
          aria-label={"追更设置 " + book.title}
          onClick={() => open("plan", book)}
          data-active={plan.notify}
        >
          {plan.goal ? <Sprout size={15} /> : <CalendarDays size={15} />}
          {planTitle(book, plan)}
        </button>
        <button aria-label={"分卷 " + book.title} onClick={() => actions.volumes(book)}>
          <BookCopy size={15} />
          分卷与番外{book.extra?.volumes.length ? " · " + book.extra.volumes.length : ""}
        </button>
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
      {book.kind === "manga" && !Number.isInteger(book.chapter) && !atChapters && (
        <small className="hint">下一话回到正篇。每日阅读按正篇整数计数。</small>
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
            title={book.kind === "manga" ? "下一话跳到下个正篇整数，番外单独计数" : undefined}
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
  const [view, setView] = useState<"cards" | "center" | "spines">("cards");
  const alerts = books.filter((b) => readingPlan(b, actions.today).notify).length;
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
        // Avoid moving a row out from under a collector marking several volumes.
        if (view === "spines") return b.createdAt.localeCompare(a.createdAt);
        return b.updatedAt.localeCompare(a.updatedAt);
      });
  }, [books, status, format, publication, tagFilter, sort, query, view]);
  function reset() {
    setFormat("");
    setStatus("");
    setPublication("");
    setTag("");
    setQuery("");
  }
  return (
    <>
      <nav className="reading-views" aria-label="书架视图">
        <button aria-pressed={view === "cards"} onClick={() => setView("cards")}>
          <LayoutGrid size={17} />
          卡片
        </button>
        <button
          aria-pressed={view === "center"}
          aria-label={kind === "manga" ? "追更中心" : "养书中心"}
          onClick={() => setView("center")}
        >
          {kind === "manga" ? <CalendarDays size={17} /> : <Sprout size={17} />}
          {kind === "manga" ? "追更中心" : "养书中心"}
          {!!alerts && <b>{alerts}</b>}
        </button>
        <button aria-pressed={view === "spines"} onClick={() => setView("spines")}>
          <LibraryBig size={17} />
          实体书柜
        </button>
      </nav>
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
          <option value="recent">{view === "spines" ? "书柜顺序" : "最近更新"}</option>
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
        view === "center" ? (
          <ReadingCenter books={list} kind={kind} today={actions.today} open={actions.open} />
        ) : view === "spines" ? (
          <Bookcase books={list} allBooks={books} open={actions.volumes} sort={sort} />
        ) : (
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
        )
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

export function ReadingShelf({
  ownerId,
  kind,
  books,
  anime,
  save,
  remove,
  busy,
  disabled,
}: ShelfProps) {
  const [today, setToday] = useState(() => shanghaiDay());
  const [phase, setPhase] = useState<ShelfLight>("day");
  const [animate, setAnimate] = useState(false);
  useEffect(() => {
    const update = () => {
      const now = new Date();
      setToday(shanghaiDay(now));
      let light: keyof typeof roomLights = "auto";
      try {
        const pref = localStorage.getItem("journal-room-light");
        if (pref && Object.hasOwn(roomLights, pref)) light = pref as keyof typeof roomLights;
        setAnimate(localStorage.getItem("journal-motion") !== "off");
      } catch {
        setAnimate(false);
      }
      setPhase(atmosphere(now, light, "auto").light);
    };
    update();
    const interval = setInterval(update, 60000);
    document.addEventListener("visibilitychange", update);
    window.addEventListener("storage", update);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("storage", update);
    };
  }, []);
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
        .sort((a, b) =>
          (b.extra?.lastReadAt ?? b.events.at(-1)?.day ?? b.createdAt).localeCompare(
            a.extra?.lastReadAt ?? a.events.at(-1)?.day ?? a.createdAt,
          ),
        )[0],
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
  async function commit(book: Book, logProgress = false, afterSave?: () => void) {
    await run(async () => {
      const original = books.find((b) => b.id === book.id);
      await save(trackReleases(original, book), logProgress);
      afterSave?.();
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
    const amount = Math.floor(book[unit]) + 1;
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
      forgetTimer(ownerId, book.id);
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
      data-animate={animate}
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
          <PendingTimer ownerId={ownerId} books={books} open={(b) => open("progress", b)} />
          {recent && <ContinueReading book={recent} open={open} phase={phase} />}
          <ReadingCollection
            key={kind}
            {...{ kind, books, anime }}
            actions={{
              open,
              locked,
              step,
              today,
              volumes: (book, edit, organize) => change({ type: "volumes", book, edit, organize }),
            }}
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
          ownerId={ownerId}
          kind={kind}
          onClose={close}
          onChoose={(seed) => {
            const duplicate = books.find(
              (b) =>
                (!!seed.bangumiId && b.bangumiId === seed.bangumiId) ||
                (!!seed.neodbId &&
                  (b.neodbId === seed.neodbId ||
                    b.url?.replace(/\/$/, "") === "https://neodb.social/book/" + seed.neodbId)) ||
                (!!seed.url && b.url === seed.url),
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
      {panel?.type === "plan" && <PlanEditor {...common} book={panel.book} />}
      {panel?.type === "volumes" && <VolumeEditor {...common} panel={panel} books={books} />}
      {panel?.type === "progress" && (
        <ReadingProgress
          ownerId={ownerId}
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
