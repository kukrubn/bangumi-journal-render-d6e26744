"use client";
import { MediaTabs, Room, Entrance, ReadingHero, useMediaSection } from "./media-room";
import { ReadingShelf } from "./reading-shelf";
import { editBook, type Book, type BookAction } from "@/lib/domain/reading";
import { updateReading } from "@/lib/domain/organizer";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { WorkspaceHeader, WorkspaceNav } from "@/components/workspace-frame";
import {
  Compass,
  Layers3,
  ExternalLink,
  NotebookPen,
  Bookmark,
  Check,
  CircleCheck,
  CirclePause,
  CircleX,
  Clapperboard,
  Download,
  FolderOpen,
  LayoutGrid,
  ListVideo,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Star,
  X,
} from "lucide-react";
import {
  airLabels,
  shanghaiDay,
  AppError,
  title,
  watchLabels,
  type Entry,
  type WatchStatus,
} from "@/lib/domain/library";
import { request, message, operationId, type Saved } from "@/lib/client";
import { playableUrl, type JournalIndex } from "@/lib/domain/journal";
import { emptyFacets, filterEntries } from "@/lib/domain/filters";
import { airedCount, debtLabel, scheduleState } from "@/lib/domain/schedule";
import { LibraryFacets } from "./facets";
import { JournalDialog } from "./journal-dialog";
import { CalendarViews } from "./watch-calendar";
import { useScheduleSync } from "./use-schedule-sync";
import { Cover } from "./cover";
import { TodayWatch } from "./today-watch";
import { watchBoard } from "@/lib/domain/today";
import { EntryEditor } from "./entry-editor";
import { ImportDialog } from "./import-dialog";
import { DecisionDialog } from "./decision-dialog";
import { EpisodeDetails, RecordDialog, type Recording } from "./episodes";
import { SyncNotice, useCloud } from "./cloud";
import { finished, type ProgressSnapshot } from "@/lib/domain/shelf-sync";
import { WindowedGrid } from "./windowed-grid";
import { Discovery } from "./discovery";
import { SeriesManager } from "./series";
import { Notifications } from "./notifications";
import {
  emptyOrganizer,
  mapOrganizer,
  type Preferences,
  type Organizer,
} from "@/lib/domain/organizer";
import "./shelf-tools.css";

type Dialog =
  | { type: "new" | "import" }
  | { type: "discover"; id?: number }
  | { type: "series"; entry?: Entry }
  | { type: "edit" | "complete" | "delete"; entry: Entry }
  | { type: "episodes"; entry: Entry }
  | { type: "record"; options: Recording }
  | { type: "journal"; entry: Entry; links?: boolean; noteId?: string; episode?: number };
type ProgressUndo = {
  entryId: string;
  requestId: string;
  version?: number;
  before?: ProgressSnapshot;
};
type Notice = { text: string; undo?: ProgressUndo; review?: Entry; conflict?: boolean };
const groups = { all: "全部番剧", ...watchLabels };
const icons = {
  all: LayoutGrid,
  watching: Play,
  planned: Bookmark,
  completed: CircleCheck,
  on_hold: CirclePause,
  dropped: CircleX,
};
type Filter = keyof typeof groups;
type Props = {
  initial: Entry[];
  initialIndex: JournalIndex;
  initialPreferences: Preferences;
  initialDay: string;
  view: "library" | "calendar";
  ownerId: string;
  email: string;
  guest?: boolean;
  pauseSchedule?: boolean;
  progressConflict?: string;
};
export function Library({
  initial,
  initialIndex,
  initialPreferences,
  initialDay,
  view,
  ownerId,
  email,
  guest = false,
  pauseSchedule = false,
  progressConflict,
}: Props) {
  const cloud = useCloud();
  const [localIndex, setIndex] = useState(initialIndex);
  const index = cloud ? initialIndex : localIndex;
  const [today, setToday] = useState(initialDay);
  const [facets, setFacets] = useState(emptyFacets);
  const [localEntries, setEntries] = useState(initial),
    [filter, setFilter] = useState<Filter>("all"),
    [query, setQuery] = useState("");
  const entries = cloud ? initial : localEntries;
  const board = useMemo(
    () => (view === "library" ? watchBoard(entries, index, today) : []),
    [view, entries, index, today],
  );
  const [localPrefs, setPrefs] = useState<Preferences>(() => ({
    minutes: initialPreferences.minutes,
    settingsVersion: initialPreferences.settingsVersion,
    organizer: initialPreferences.organizer,
  }));
  const prefs = cloud ? initialPreferences : localPrefs;
  const organizer = useMemo(() => {
    if (!prefs.organizer) return emptyOrganizer();
    return mapOrganizer(prefs.organizer, new Map(entries.map((e) => [e.id, e.id])));
  }, [prefs.organizer, entries]);
  const media = useMediaSection(view === "library");
  const [bookBusy, setBookBusy] = useState(false);
  const books = organizer.books ?? [];
  const selected = books.filter((b) => b.kind === media.active);
  async function writeBook(action: BookAction) {
    setBookBusy(true);
    try {
      if (cloud) await cloud.engine.enqueueReading(action);
      else await saveOrganizer(updateReading(organizer, action));
    } finally {
      setBookBusy(false);
    }
  }
  const saveBook = async (next: Book, log = true) => {
    const current = books.find((b) => b.id === next.id);
    if (next.revision && !current) throw new AppError(409, "书籍已被移除，请重新打开书架");
    await writeBook(editBook(current, next, log));
  };
  const removeBook = async (book: Book) => writeBook(editBook(book, null));
  const savingPrefs = useRef(false);
  const [saving, setSaving] = useState(false);
  const prefsDisabled = saving || (!!cloud && (pauseSchedule || prefs.organizer === undefined));
  const [sort, setSort] = useState("recent"),
    [dialog, setDialog] = useState<Dialog | null>(null);
  const [busy, setBusy] = useState<Set<string>>(new Set()),
    [pending, setPending] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<Notice | null>(null),
    [warning, setWarning] = useState("");
  const mutation = useRef(0),
    readSeq = useRef(0),
    inFlight = useRef(new Set<string>()),
    pendingRef = useRef<Record<string, string>>({});
  const storage = "bangumi-progress:" + ownerId;
  const latest = useRef(entries);
  useEffect(() => {
    latest.current = entries;
  }, [entries]);
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(storage) ?? "{}");
      if (saved && typeof saved === "object") {
        pendingRef.current = saved;
        setPending(saved);
      }
    } catch {}
  }, [storage]);
  function remember(id: string, token?: string) {
    const next = { ...pendingRef.current };
    if (token) next[id] = token;
    else delete next[id];
    pendingRef.current = next;
    setPending(next);
    try {
      sessionStorage.setItem(storage, JSON.stringify(next));
    } catch {}
  }
  const refresh = useCallback(async () => {
    if (cloud) return cloud.engine.refresh();
    const seq = ++readSeq.current,
      epoch = mutation.current;
    try {
      setToday(shanghaiDay());
      const result = await request<Preferences & { entries: Entry[]; index: JournalIndex }>(
        "/api/library",
      );
      if (seq === readSeq.current && epoch === mutation.current) {
        setEntries(result.entries);
        setIndex(result.index);
        setPrefs({
          minutes: result.minutes,
          settingsVersion: result.settingsVersion,
          organizer: result.organizer,
        });
        setWarning("");
      }
    } catch (e) {
      if (seq === readSeq.current) setWarning(message(e));
    }
  }, [cloud]);
  const schedule = useScheduleSync(
    entries,
    guest || media.active !== "anime" || pauseSchedule || !!dialog || busy.size > 0,
    refresh,
  );
  async function saveOrganizer(next: Organizer) {
    if (prefsDisabled || savingPrefs.current) throw new AppError(409, "请等待当前同步完成");
    savingPrefs.current = true;
    setSaving(true);
    try {
      const result = await request<Preferences>("/api/library/organizer", "PATCH", {
        organizer: cloud ? { series: next.series, reminders: next.reminders } : next,
        version: prefs.settingsVersion,
      });
      mutation.current++;
      if (cloud) await refresh();
      else setPrefs(result);
    } catch (error) {
      if (error instanceof AppError && error.status === 409) await refresh();
      throw error;
    } finally {
      savingPrefs.current = false;
      setSaving(false);
    }
  }
  async function collect(id: number, status: "planned" | "watching") {
    const existing = latest.current.find((e) => e.bangumi_id === id);
    if (existing) return existing;
    const result = await request<Saved>("/api/library/import", "POST", { subjectId: id, status });
    cloud?.engine.confirmed(result.entry);
    accept(result, result.created ? "已收藏《" + title(result.entry) + "》" : "已在片单中", false);
    return result.entry;
  }
  const openEntry = (entry: Entry) => setDialog({ type: "episodes", entry });
  async function journalChanged() {
    mutation.current++;
    await refresh();
  }
  useEffect(() => {
    const visible = () => {
      if (document.visibilityState !== "visible") return;
      if (cloud) setToday(shanghaiDay());
      else void refresh();
    };
    window.addEventListener("focus", visible);
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("online", visible);
    const t = setInterval(visible, 45000);
    return () => {
      clearInterval(t);
      window.removeEventListener("focus", visible);
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("online", visible);
    };
  }, [refresh, cloud]);
  useEffect(() => {
    if (!progressConflict) {
      setNotice((n) => (n?.conflict ? null : n));
      return;
    }
    setDialog((d) => (d?.type === "complete" && d.entry.id === progressConflict ? null : d));
    setNotice({ text: "这次观看记录未同步，请核对云端进度", conflict: true });
  }, [progressConflict]);
  useEffect(() => {
    if (!notice || dialog) return;
    const t = setTimeout(() => setNotice(null), notice.undo || notice.review ? 10_000 : 4200);
    return () => clearTimeout(t);
  }, [notice, dialog]);
  function accept(result: Saved, text: string, close: boolean, before?: ProgressSnapshot) {
    mutation.current++;
    const old = latest.current.find((e) => e.id === result.entry.id);
    if (old && old.version > result.entry.version) {
      if (close) setDialog(null);
      return;
    }
    if (!cloud)
      setEntries((rows) => {
        const current = rows.find((e) => e.id === result.entry.id);
        if (current && current.version > result.entry.version) return rows;
        return [result.entry, ...rows.filter((e) => e.id !== result.entry.id)];
      });
    if (result.suggestCompletion) setDialog({ type: "complete", entry: result.entry });
    else if (close) setDialog(null);
    setNotice({
      text,
      review:
        result.advanced && (!result.replayed || result.undoRequestId) ? result.entry : undefined,
      undo: result.undoRequestId
        ? {
            entryId: result.entry.id,
            requestId: result.undoRequestId,
            version: result.entry.version,
            before,
          }
        : undefined,
    });
    setWarning("");
  }
  function record(options: Recording) {
    if (pendingRef.current[options.entry.id]) {
      setWarning("请先在片单上重试上次的 +1，再记录集数。");
      setDialog(null);
      return;
    }
    setDialog({ type: "record", options });
  }
  function write(entry: Entry, episode: number, noteId?: string) {
    setNotice(null);
    setDialog({ type: "journal", entry, episode: noteId ? undefined : episode, noteId });
  }
  async function plus(entry: Entry) {
    if (inFlight.current.has(entry.id)) return;
    inFlight.current.add(entry.id);
    setBusy(new Set(inFlight.current));
    const token = pendingRef.current[entry.id] || operationId();
    const queued = cloud && !pendingRef.current[entry.id];
    if (!queued) remember(entry.id, token);
    try {
      const next = queued
        ? await cloud.engine.enqueue({
            kind: "progress",
            entryId: entry.id,
            version: entry.version,
            id: token,
            at: new Date().toISOString(),
          })
        : null;
      const result: Saved = next
        ? {
            entry: next.entry,
            advanced: true,
            suggestCompletion: finished(next.entry),
            undoRequestId: token,
          }
        : await request<Saved>("/api/library/" + entry.id + "/progress", "POST", {
            requestId: token,
          });
      if (!queued) remember(entry.id);
      accept(
        result,
        result.advanced
          ? "《" +
              title(result.entry) +
              "》当前看到第 " +
              result.entry.watched_episodes +
              " 集" +
              (entry.watch_status === "planned" && result.entry.watch_status === "watching"
                ? "，已移至在看"
                : "")
          : "已达到当前总集数",
        dialog?.type === "episodes",
        queued
          ? {
              watch_status: entry.watch_status,
              watched_episodes: entry.watched_episodes,
              last_watched_at: entry.last_watched_at,
            }
          : undefined,
      );
      if (!queued) void refresh();
    } catch (e) {
      if (e instanceof AppError && [400, 403, 404, 422].includes(e.status)) remember(entry.id);
      if (e instanceof AppError && [404, 409].includes(e.status)) void refresh();
      setDialog((current) =>
        current?.type === "episodes" && current.entry.id === entry.id ? null : current,
      );
      setWarning(
        message(e) + (pendingRef.current[entry.id] ? "。点击卡片上的重试可确认这次进度。" : ""),
      );
    } finally {
      inFlight.current.delete(entry.id);
      setBusy(new Set(inFlight.current));
    }
  }
  async function undoProgress(undo: ProgressUndo) {
    const { entryId, requestId } = undo;
    if (inFlight.current.has(entryId)) return;
    inFlight.current.add(entryId);
    setBusy(new Set(inFlight.current));
    try {
      const predicted =
        cloud && undo.before && undo.version
          ? await cloud.engine.enqueue({
              kind: "undo",
              id: operationId(),
              entryId,
              at: new Date().toISOString(),
              requestId,
              before: undo.before,
              version: undo.version,
            })
          : null;
      const result =
        predicted ??
        (await request<Saved>("/api/library/" + entryId + "/progress", "DELETE", { requestId }));
      const restored =
        result.entry.watch_status === "planned"
          ? "已回到想看"
          : "已看 " + result.entry.watched_episodes + " 集";
      accept(result, "已撤销这次 +1，" + restored, false);
      if (!predicted) void refresh();
      setDialog((current) =>
        current?.type === "complete" && current.entry.id === entryId ? null : current,
      );
    } catch (e) {
      if (e instanceof AppError && [404, 409].includes(e.status)) {
        setDialog((current) =>
          current?.type === "complete" && current.entry.id === entryId ? null : current,
        );
        await refresh();
        setNotice({ text: message(e) });
      } else {
        setWarning(message(e));
      }
    } finally {
      inFlight.current.delete(entryId);
      setBusy(new Set(inFlight.current));
    }
  }
  const counts = useMemo(() => {
    const c = {
      all: entries.length,
      watching: 0,
      planned: 0,
      completed: 0,
      on_hold: 0,
      dropped: 0,
    };
    for (const e of entries) c[e.watch_status]++;
    return c;
  }, [entries]);
  const visible = useMemo(
    () => filterEntries(entries, index, today, filter, facets, query, sort),
    [entries, index, today, filter, facets, query, sort],
  );
  function clearFilters() {
    setFilter("all");
    setQuery("");
    setFacets(emptyFacets);
  }
  function openJournal(entry: Entry, noteId?: string) {
    setDialog({ type: "journal", entry, noteId });
  }
  const existing = useMemo(
    () => new Set(entries.flatMap((e) => (e.bangumi_id ? [e.bangumi_id] : []))),
    [entries],
  );
  function newEntry(s: Saved) {
    cloud?.engine.confirmed(s.entry);
    clearFilters();
    accept(
      s,
      s.created === false ? "已核对并刷新条目资料" : "已保存《" + title(s.entry) + "》",
      true,
    );
  }
  function home() {
    clearFilters();
    if (view === "library") media.select("room");
    window.scrollTo({ top: 0 });
  }
  const groupButtons = (Object.keys(groups) as Filter[]).map((k) => {
    const Icon = icons[k];
    return (
      <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)}>
        <Icon size={17} />
        <span>{groups[k]}</span>
        <small>{counts[k]}</small>
      </button>
    );
  });
  return (
    <div className="library-page">
      <WorkspaceHeader
        email={email}
        guest={guest}
        onError={setWarning}
        unconfirmed={Object.keys(pending).length > 0}
      />
      <div className="shell">
        <aside className="side">
          <WorkspaceNav view={view} guest={guest} onCurrent={home} />
          {view === "library" && media.active === "anime" && (
            <>
              <h2>片单分组</h2>
              <nav aria-label="片单状态">{groupButtons}</nav>
              <LibraryFacets
                sidebar
                value={facets}
                change={setFacets}
                entries={entries}
                tags={index.tags}
                clear={clearFilters}
              />
            </>
          )}
        </aside>
        <main className="library-main">
          {cloud && <SyncNotice />}
          {warning && (
            <div className="warn-line" role="alert">
              <span>{warning}</span>
              <button className="text-button" onClick={() => void refresh()}>
                刷新片单
              </button>
            </div>
          )}
          {schedule.failure && entries.some((e) => e.id === schedule.failure?.id) && (
            <div className="warn-line" role="status">
              <span>
                《{title(entries.find((e) => e.id === schedule.failure!.id)!)}》章节同步失败。
                {schedule.failure.text}
              </span>
              <button
                className="text-button"
                disabled={!!schedule.active}
                onClick={() => {
                  const e = entries.find((row) => row.id === schedule.failure?.id);
                  if (e) void schedule.sync(e).catch(() => {});
                }}
              >
                重试同步
              </button>
            </div>
          )}
          {view === "library" && <MediaTabs media={media} />}
          <div className="media-stage">
            {view === "library" && <Entrance media={media} books={selected} />}
            {view === "calendar" ? (
              <CalendarViews
                entries={entries}
                index={index}
                today={today}
                open={openJournal}
                record={record}
                write={write}
              />
            ) : media.active === "room" ? (
              <Room
                ownerId={ownerId}
                board={board}
                reminders={organizer.reminders}
                today={today}
                media={media}
                entries={entries}
                books={books}
                events={index.watch_events ?? []}
                guest={guest}
              />
            ) : media.active !== "anime" ? (
              <>
                <ReadingHero books={selected} novel={media.active === "novel"} />
                <ReadingShelf
                  ownerId={ownerId}
                  key={media.active}
                  kind={media.active}
                  books={selected}
                  anime={entries}
                  save={saveBook}
                  remove={removeBook}
                  busy={bookBusy || saving}
                  disabled={!!cloud && prefs.organizer === undefined}
                />
              </>
            ) : (
              <>
                <section className="hero">
                  <div className="hero-copy">
                    <h1>我的片单</h1>
                    <p>
                      {counts.all} 部番剧 <span>·</span> {counts.watching} 部在看
                    </p>
                    <div className="actions">
                      <button
                        className="btn hero-primary"
                        onClick={() => setDialog({ type: "import" })}
                      >
                        <Download size={17} />从 Bangumi 导入
                      </button>
                      <button
                        className="btn hero-secondary"
                        onClick={() => setDialog({ type: "new" })}
                      >
                        <Plus size={17} />
                        手动添加
                      </button>
                    </div>
                  </div>
                </section>
                <div className="mobile-add-actions">
                  <button className="btn primary" onClick={() => setDialog({ type: "import" })}>
                    <Download size={16} />从 Bangumi 导入
                  </button>
                  <button className="btn neutral" onClick={() => setDialog({ type: "new" })}>
                    <Plus size={16} />
                    手动添加
                  </button>
                </div>
                <div className="shelf-tools" role="group" aria-label="探索与追番">
                  <button type="button" onClick={() => setDialog({ type: "discover" })}>
                    <Compass size={18} />
                    新番探索
                  </button>
                  <button type="button" onClick={() => setDialog({ type: "series" })}>
                    <Layers3 size={18} />
                    我的系列
                  </button>
                  <Notifications
                    board={board}
                    entries={entries}
                    index={index}
                    today={today}
                    openEntry={openEntry}
                    value={organizer.reminders}
                    save={(reminders) => saveOrganizer({ ...organizer, reminders })}
                    disabled={prefsDisabled}
                  />
                </div>
                {filter === "all" && !query.trim() && visible.length === entries.length && (
                  <TodayWatch
                    minutes={prefs.minutes}
                    board={board}
                    index={index}
                    today={today}
                    busy={busy}
                    pending={pending}
                    plus={plus}
                    openLinks={(entry) => setDialog({ type: "journal", entry, links: true })}
                  />
                )}
                <nav className="mobile-groups" aria-label="移动端片单状态">
                  {groupButtons}
                </nav>
                <section aria-label="片单">
                  <div className="collection-toolbar">
                    <h2>
                      <ListVideo size={21} />
                      {groups[filter]} <small>{visible.length}</small>
                    </h2>
                    <div className="filter-tools">
                      <label className="search-box">
                        <Search size={16} />
                        <input
                          aria-label="搜索片单"
                          placeholder="搜索片单"
                          value={query}
                          onChange={(e) => setQuery(e.target.value)}
                        />
                        {query && (
                          <button aria-label="清空搜索" onClick={() => setQuery("")}>
                            <X size={14} />
                          </button>
                        )}
                      </label>
                      <select
                        aria-label="片单排序"
                        value={sort}
                        onChange={(e) => setSort(e.target.value)}
                      >
                        <option value="recent">最近观看</option>
                        <option value="added">最近添加</option>
                        <option value="title">名称排序</option>
                        <option value="premiere">开播日期</option>
                        <option value="rating">个人评分</option>
                        <option value="debt">欠番最多</option>
                      </select>
                    </div>
                  </div>
                  <LibraryFacets
                    value={facets}
                    change={setFacets}
                    entries={entries}
                    tags={index.tags}
                    clear={clearFilters}
                  />
                  {visible.length ? (
                    <WindowedGrid
                      count={visible.length}
                      key={JSON.stringify([filter, facets, sort, query])}
                    >
                      {(i) => {
                        const e = visible[i];
                        return (
                          <EntryCard
                            key={e.id}
                            entry={e}
                            index={index}
                            today={today}
                            onOpen={() => openJournal(e)}
                            onDetails={() => setDialog({ type: "episodes", entry: e })}
                            onProgress={() =>
                              record({
                                entry: e,
                                mode:
                                  e.total_episodes && e.watched_episodes >= e.total_episodes
                                    ? "history"
                                    : "advance",
                              })
                            }
                            pending={!!pending[e.id]}
                            busy={busy.has(e.id)}
                            onEdit={() => setDialog({ type: "edit", entry: e })}
                            onPlus={() => void plus(e)}
                          />
                        );
                      }}
                    </WindowedGrid>
                  ) : (
                    <div className="empty">
                      <div className="empty-icon">
                        {entries.length ? <FolderOpen size={31} /> : <Clapperboard size={32} />}
                      </div>
                      <h3>{entries.length ? "没有匹配的番剧" : "片单还是空的"}</h3>
                      <p>
                        {entries.length
                          ? "可以调整分组、关键词或组合筛选。"
                          : "导入一部想看的番剧，或手动记录你的第一部。"}
                      </p>
                      <button
                        className="btn neutral"
                        onClick={() =>
                          entries.length ? clearFilters() : setDialog({ type: "import" })
                        }
                      >
                        {entries.length ? "查看全部番剧" : "导入第一部番剧"}
                      </button>
                    </div>
                  )}
                </section>
              </>
            )}
          </div>
        </main>
      </div>
      <WorkspaceNav view={view} guest={guest} mobile onCurrent={home} />
      {notice && !dialog && (
        <div className="toast" role="status">
          <Check size={16} />
          <span>{notice.text}</span>
          {notice.conflict && (
            <button
              className="undo-action"
              type="button"
              onClick={() => {
                document
                  .querySelector(".sync-notice.conflict")
                  ?.scrollIntoView({ block: "center" });
                setNotice(null);
              }}
            >
              去核对
            </button>
          )}
          {notice.review && (
            <button
              className="undo-action quick-review"
              onClick={() => notice.review && write(notice.review, notice.review.watched_episodes)}
            >
              写短评
            </button>
          )}
          {notice.review?.watch_status === "completed" && notice.review.bangumi_id && (
            <button
              className="undo-action"
              onClick={() => {
                setDialog({ type: "series", entry: notice.review });
                setNotice(null);
              }}
            >
              找续作
            </button>
          )}
          {notice.undo && (
            <button
              className="undo-action"
              disabled={busy.has(notice.undo.entryId)}
              onClick={() => notice.undo && void undoProgress(notice.undo)}
            >
              撤销
            </button>
          )}
        </div>
      )}
      {dialog?.type === "discover" && (
        <Discovery
          initialId={dialog.id}
          entries={entries}
          collect={collect}
          close={() => setDialog(null)}
          openEntry={openEntry}
        />
      )}
      {dialog?.type === "series" && (
        <SeriesManager
          initialEntry={dialog.entry}
          entries={entries}
          collect={collect}
          close={() => setDialog(null)}
          openEntry={openEntry}
          value={organizer.series}
          save={(series) => saveOrganizer({ ...organizer, series })}
          disabled={prefsDisabled}
        />
      )}
      {dialog?.type === "episodes" &&
        entries
          .filter((e) => e.id === dialog.entry.id)
          .map((entry) => (
            <EpisodeDetails
              key={entry.id}
              entry={entry}
              index={index}
              today={today}
              record={record}
              write={write}
              close={() => setDialog(null)}
              edit={() => setDialog({ type: "edit", entry })}
              journal={() => openJournal(entry)}
              discover={() => setDialog({ type: "discover", id: entry.bangumi_id ?? undefined })}
              series={() => setDialog({ type: "series", entry })}
              plus={() => void plus(entry)}
              busy={busy.has(entry.id) || !!pending[entry.id]}
            />
          ))}
      {dialog?.type === "record" && (
        <RecordDialog
          options={dialog.options}
          today={today}
          close={() => setDialog(null)}
          conflict={() => {
            setDialog(null);
            setNotice({ text: "记录已变化，请核对新进度后重试" });
            void refresh();
          }}
          saved={(result, feedback) => {
            accept(result, feedback, true);
            if (!cloud) void refresh();
          }}
        />
      )}
      {dialog?.type === "journal" && entries.some((e) => e.id === dialog.entry.id) && (
        <JournalDialog
          key={dialog.entry.id}
          initialTab={dialog.links ? "link" : "note"}
          initialNoteId={dialog.noteId}
          initialEpisode={dialog.episode}
          entry={entries.find((e) => e.id === dialog.entry.id)!}
          index={index}
          today={today}
          onClose={() => setDialog(null)}
          onChange={journalChanged}
          onSync={schedule.sync}
          syncing={schedule.active === dialog.entry.id}
        />
      )}
      {dialog?.type === "import" && (
        <ImportDialog existing={existing} onClose={() => setDialog(null)} onSave={newEntry} />
      )}
      {(dialog?.type === "new" || dialog?.type === "edit") && (
        <EntryEditor
          key={dialog.type === "edit" ? dialog.entry.id : "new"}
          entry={dialog.type === "edit" ? dialog.entry : undefined}
          onClose={() => setDialog(null)}
          onSave={
            dialog.type === "new"
              ? newEntry
              : (s) => {
                  accept(s, "修改已保存", true);
                  cloud?.engine.confirmed(s.entry);
                }
          }
          onDelete={(e) => setDialog({ type: "delete", entry: e })}
          onConflict={() => void refresh()}
        />
      )}
      {(dialog?.type === "complete" || dialog?.type === "delete") && (
        <DecisionDialog
          key={dialog.type + dialog.entry.id}
          deleting={dialog.type === "delete"}
          entry={dialog.entry}
          onClose={() => setDialog(null)}
          onConflict={() => void refresh()}
          onSaved={(s) => accept({ ...s, advanced: true }, "已标为已看", true)}
          onUndo={
            dialog.type === "complete" && notice?.undo?.entryId === dialog.entry.id
              ? () => undoProgress(notice.undo!)
              : undefined
          }
          onRemoved={(id) => {
            mutation.current++;
            remember(id);
            if (cloud) cloud.engine.confirmed(id);
            else setEntries((x) => x.filter((e) => e.id !== id));
            setDialog(null);
            setNotice({ text: "已删除番剧" });
          }}
        />
      )}
    </div>
  );
}
function EntryCard({
  entry: e,
  index,
  today,
  onOpen,
  onDetails,
  onProgress,
  pending,
  busy,
  onEdit,
  onPlus,
}: {
  entry: Entry;
  index: JournalIndex;
  today: string;
  onOpen: () => void;
  onDetails: () => void;
  onProgress: () => void;
  pending: boolean;
  busy: boolean;
  onEdit: () => void;
  onPlus: () => void;
}) {
  const cap = e.total_episodes !== null && e.watched_episodes >= e.total_episodes;
  const episodes = index.episodes[e.id] ?? [];
  const debt = airedCount(e, episodes, today);
  const tags = index.tags.filter((t) => index.assignments[e.id]?.includes(t.id));
  const firstLink = index.links[e.id]?.find((l) => playableUrl(l.url));
  const meta = [
    e.platform,
    e.premiere_date?.slice(0, 4),
    airLabels[scheduleState(e, episodes, today)],
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <article className="entry-card">
      <div className="poster">
        <Cover url={e.cover_url} name={title(e)} />
        <button className="open-episodes" onClick={onDetails} aria-label={"分集详情 " + title(e)} />
        <span className={"status-label " + e.watch_status}>{watchLabels[e.watch_status]}</span>
        <button className="edit-btn" onClick={onEdit} aria-label={"编辑 " + title(e)}>
          <Pencil size={15} />
        </button>
      </div>
      <div className="card-body">
        <h3>
          <button onClick={onOpen}>{title(e)}</button>
        </h3>
        <p className="card-meta">{meta}</p>
        <span className="card-debt">{debtLabel(debt)}</span>
        {tags.length > 0 && (
          <div className="card-tags">
            {tags.map((t) => (
              <span key={t.id}>{t.name}</span>
            ))}
          </div>
        )}
        {e.personal_rating !== null && (
          <span className="card-score">
            <Star size={13} />
            {e.personal_rating} 分
          </span>
        )}
        <div className="progress-row">
          <button
            className="progress-info"
            onClick={onProgress}
            disabled={busy || pending}
            aria-label={"记录观看 " + title(e)}
          >
            <span>
              已看 <b>{e.watched_episodes}</b>
              {e.total_episodes ? " / " + e.total_episodes : ""} 集
            </span>
            {e.total_episodes ? (
              <progress
                max={e.total_episodes}
                value={Math.min(e.total_episodes, e.watched_episodes)}
                aria-label="观看进度"
              />
            ) : (
              <small>总集数待定</small>
            )}
          </button>
          <button
            className="plus-btn"
            aria-label={(pending ? "重试进度 " : "进度加一 ") + title(e)}
            disabled={busy || (cap && !pending)}
            onClick={onPlus}
          >
            {busy ? <RefreshCw size={15} className="spin" /> : pending ? "重试" : "+1"}
          </button>
        </div>
        <div className="card-shortcuts">
          <button onClick={onDetails} aria-label={"查看分集 " + title(e)}>
            <ListVideo size={14} />
            分集
          </button>
          <button onClick={onOpen} aria-label={"打开手记 " + title(e)}>
            <NotebookPen size={14} />
            手记{index.notes[e.id]?.length ? " " + index.notes[e.id].length : ""}
          </button>
          {firstLink && (
            <a href={playableUrl(firstLink.url)!} target="_blank" rel="noopener noreferrer">
              <ExternalLink size={14} />
              {firstLink.label}
            </a>
          )}
        </div>
        {e.total_episodes && e.watched_episodes > e.total_episodes ? (
          <small className="caution">计划集数已调低，请核对进度</small>
        ) : null}
      </div>
    </article>
  );
}
