"use client";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { CalendarDays, Check, ChevronRight, Pause, Plus, Sprout } from "lucide-react";
import { Modal } from "@/components/ui/dialog";
import { shanghaiDay } from "@/lib/domain/library";
import {
  cadenceLabels,
  emptyExtra,
  nextRelease,
  readingPlan,
  type ReadingExtra,
} from "@/lib/domain/reading-extra";
import type { Book } from "@/lib/domain/reading";
import { ReadLink, publications, unitOf } from "./reading-editor";
import { WindowedGrid } from "./windowed-grid";

type Plan = ReturnType<typeof readingPlan>;
const dayLabel = (date: string) =>
  date.slice(5).replace("-", "/") + " 周" + "日一二三四五六"[new Date(date).getUTCDay()];
const format = (n: number) => n.toLocaleString("zh-CN");
function when(book: Book, p: Plan) {
  if (book.publication === "hiatus") return "休刊中";
  if (book.publication === "finished") return "已完结";
  if (p.quiet) return "养书静音中";
  if (p.updatedToday) return "今日已记录";
  if (p.dueToday) return "预计今日更新";
  if (p.next) return "预计 " + dayLabel(p.next);
  return book.publication === "unknown" ? "待设置" : "不定期";
}
export function planTitle(book: Book, p: Plan) {
  if (p.ready) return "已攒够";
  if (p.goal) return "养书中";
  if (p.next || p.updatedToday || book.publication === "hiatus") return when(book, p);
  return book.kind === "manga" ? "追更设置" : "养书设置";
}
// Book metadata is advisory. Bangumi does not guarantee that chapter
// counts and the user's edition use the same numbering.
const cache = new Map<string, { expires: number; value: Promise<number | null> }>();
let nextQuery = 0;
function catalogCount(id: number, kind: Book["kind"]) {
  const key = kind + "/" + id,
    now = Date.now(),
    hit = cache.get(key);
  if (hit && hit.expires > now) return hit.value;
  const delay = Math.max(0, nextQuery - now);
  if (delay > 12500) return Promise.reject(new Error("busy"));
  nextQuery = now + delay + 1100;
  const value = (async () => {
    if (delay) await new Promise((r) => setTimeout(r, delay));
    const params = new URLSearchParams({ kind, provider: "bangumi", q: String(id), page: "1" });
    const res = await fetch("/api/guest/catalog/books?" + params, {
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      redirect: "error",
      signal: AbortSignal.timeout(18000),
    });
    if (!res.ok) throw new Error("unavailable");
    const hit = (await res.json()).items?.[0],
      b = hit?.seed;
    if (b?.bangumiId !== id || !hit.label?.endsWith("系列")) return null;
    const count = b.publication === "finished" ? b.totalChapters : b.latestChapter;
    return Number.isSafeInteger(count) && count > 0 ? (count as number) : null;
  })();
  if (cache.size > 100) cache.delete(cache.keys().next().value!);
  cache.set(key, { expires: now + 3600000, value });
  value.catch(() => cache.delete(key));
  return value;
}
function CatalogHint({
  book,
  automatic,
  accept,
  minimum,
  preview = false,
}: {
  book: Book;
  automatic: boolean;
  accept: (count: number) => void;
  minimum: number;
  preview?: boolean;
}) {
  const [state, set] = useState<number | null | "failed" | "loading">();
  const [clicked, request] = useState(0);
  const id = book.bangumiId;
  useEffect(() => {
    if (!id || (!automatic && !clicked)) return;
    let active = true;
    function query() {
      if (!id || !active) return;
      if (!navigator.onLine) {
        set("failed");
        return;
      }
      set("loading");
      catalogCount(id, book.kind).then(
        (count) => {
          if (active) set(count);
        },
        () => {
          if (active) set("failed");
        },
      );
    }
    query();
    window.addEventListener("online", query);
    return () => {
      active = false;
      window.removeEventListener("online", query);
    };
  }, [id, book.kind, automatic, clicked]);
  if (!id) return null;
  if (state === undefined || state === "failed")
    return (
      <button className="text-button" type="button" onClick={() => request((t) => t + 1)}>
        {state === "failed" ? "暂未查到，重试" : "核对 Bangumi 收录进度"}
      </button>
    );
  if (state === "loading") return <p className="hint">正在核对系列条目…</p>;
  if (state === null) return <p className="hint">此系列暂无可核对的章节数，请手动填写。</p>;
  const usable = state > minimum && (!book.totalChapters || state <= book.totalChapters);
  return (
    <div className="serial-quick">
      <span>
        Bangumi 收录 {state} {unitOf(book)}
      </span>
      {usable ? (
        <button type="button" className="text-button" onClick={() => accept(state)}>
          {preview ? "核对更新" : "采用 " + state + " " + unitOf(book)}
        </button>
      ) : (
        <small>保留当前记录</small>
      )}
    </div>
  );
}

type EditorProps = {
  book: Book;
  busy: boolean;
  disabled: boolean;
  error: string;
  close: () => void;
  commit: (book: Book) => void;
};
export function PlanEditor({ book, busy, disabled, error, close, commit }: EditorProps) {
  const extra = book.extra ?? emptyExtra();
  const unit = unitOf(book);
  const today = shanghaiDay();
  const [publication, setPublication] = useState(book.publication);
  const [latest, setLatest] = useState(String(book.latestChapter ?? ""));
  const [cadence, setCadence] = useState(extra.cadence);
  const [anchor, setAnchor] = useState(extra.anchor ?? today);
  const [unitGoal, setUnitGoal] = useState(extra.goalUnit);
  const [goal, setGoal] = useState(String(extra.goal ?? ""));
  const [per, setPer] = useState(String(extra.wordsPerChapter ?? ""));
  const [size, setSize] = useState(String(extra.intervalSize));
  const [auto, setAuto] = useState(!!extra.checkCatalog);
  const [quiet, setQuiet] = useState(extra.quiet);
  const weekly = cadence === "weekly" || cadence === "biweekly";
  const lock = busy || disabled;
  const preview: ReadingExtra = {
    ...extra,
    checkCatalog: auto,
    cadence,
    anchor: cadence === "irregular" ? null : anchor,
    goal: goal ? Number(goal) : null,
    goalUnit: unitGoal,
    wordsPerChapter: per ? Number(per) : null,
    intervalSize: Number(size) || 1,
    quiet,
  };
  const due = nextRelease(preview, today);
  function changeWeek(day: number) {
    const base = new Date(anchor || today);
    base.setUTCDate(base.getUTCDate() + ((day - base.getUTCDay() + 7) % 7));
    setAnchor(base.toISOString().slice(0, 10));
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock) return;
    commit({
      ...book,
      publication,
      latestChapter: latest === "" ? null : Number(latest),
      extra: preview,
    });
  }
  return (
    <Modal title="追更与养书" description={book.title} onClose={close} busy={busy}>
      <form className="reading-form serial-editor" onSubmit={submit}>
        <div className="modal-body fields">
          <div className="form-pair">
            <label>
              出版状态
              <select
                name="publication"
                value={publication}
                onChange={(e) => setPublication(e.target.value as Book["publication"])}
              >
                {Object.entries(publications).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              最新{unit}数
              <input
                name="latestChapter"
                type="number"
                min={0}
                max={book.totalChapters ?? 1e7}
                step={book.kind === "manga" ? 0.01 : 1}
                value={latest}
                onChange={(e) => setLatest(e.target.value)}
                placeholder="未知"
              />
            </label>
          </div>
          <div className="serial-quick">
            <span>
              已读 {book.chapter} {unit}
            </span>
            <button
              type="button"
              className="btn small neutral"
              disabled={
                lock || Math.max(Number(latest), book.chapter) >= (book.totalChapters ?? 1e7)
              }
              onClick={() =>
                setLatest(
                  String(
                    Math.min(
                      book.totalChapters ?? 1e7,
                      Math.floor(Math.max(Number(latest), book.chapter)) + 1,
                    ),
                  ),
                )
              }
            >
              <Plus size={15} /> 更新一{unit}
            </button>
          </div>
          {!!book.bangumiId && (
            <fieldset className="reading-position">
              <legend>系列资料</legend>
              <label className="reading-toggle">
                <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
                进入追更或养书中心时自动核对
              </label>
              <p className="hint">
                仅向 Bangumi 查询条目编号。不同版本的章节可能有差异，请核对后采用并保存。
              </p>
              <CatalogHint
                book={book}
                automatic={auto}
                minimum={Math.max(book.chapter, Number(latest))}
                accept={(n) => setLatest(String(n))}
              />
            </fieldset>
          )}
          <fieldset className="reading-position">
            <legend>更新日历</legend>
            <div className="form-pair">
              <label>
                更新频率
                <select
                  name="cadence"
                  value={cadence}
                  onChange={(e) => setCadence(e.target.value as ReadingExtra["cadence"])}
                >
                  {Object.entries(cadenceLabels).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              {cadence !== "irregular" && (
                <label>
                  每次更新{unit}数
                  <input
                    name="intervalSize"
                    type="number"
                    min={1}
                    max={100000}
                    required
                    value={size}
                    onChange={(e) => setSize(e.target.value)}
                  />
                </label>
              )}
            </div>
            {cadence !== "irregular" && (
              <>
                <label>
                  更新基准日
                  <input
                    name="anchor"
                    type="date"
                    value={anchor}
                    min="0001-01-01"
                    max="9999-12-31"
                    required
                    onChange={(e) => setAnchor(e.target.value)}
                  />
                </label>
                {weekly && (
                  <div role="group" className="serial-weekdays" aria-label="选择更新星期">
                    {Array.from("一二三四五六日", (d, i) => (
                      <button
                        key={d}
                        className="btn small neutral"
                        type="button"
                        aria-label={"周" + d}
                        aria-pressed={new Date(anchor).getUTCDay() === (i + 1) % 7}
                        onClick={() => changeWeek((i + 1) % 7)}
                      >
                        {d}
                      </button>
                    ))}
                  </div>
                )}
                <p className="hint">
                  {publication === "hiatus" || publication === "finished"
                    ? "当前暂停预计更新。"
                    : due
                      ? "从基准日起推算，预计 " + dayLabel(due) + " 更新。"
                      : ""}{" "}
                  {cadence === "monthly" && "遇到短月按月末推算。"}
                </p>
              </>
            )}
            <p className="hint">手动记录到最新{unit}，按正篇计算积攒量。预计更新不会自动计入。</p>
          </fieldset>
          <fieldset className="reading-position">
            <legend>积攒目标</legend>
            <div className="form-pair">
              <label>
                目标数量
                <input
                  name="goal"
                  type="number"
                  min={1}
                  max={unitGoal === "words" ? 1e10 : 1e7}
                  placeholder="留空关闭"
                  value={goal}
                  onChange={(e) => setGoal(e.target.value)}
                />
              </label>
              <label>
                目标单位
                <select
                  name="goalUnit"
                  value={unitGoal}
                  onChange={(e) => setUnitGoal(e.target.value as ReadingExtra["goalUnit"])}
                >
                  <option value="chapters">{unit}</option>
                  <option value="words">字（估算）</option>
                </select>
              </label>
            </div>
            {unitGoal === "words" && (
              <label>
                平均每{unit}字数
                <input
                  type="number"
                  name="wordsPerChapter"
                  min={1}
                  max={1e6}
                  value={per}
                  onChange={(e) => setPer(e.target.value)}
                  required={!!goal}
                />
              </label>
            )}
            <label className="reading-toggle">
              <input type="checkbox" checked={quiet} onChange={(e) => setQuiet(e.target.checked)} />
              养书期间隐藏更新提醒
            </label>
            <p className="hint">达标后自动进入「待读」。仅在应用内提醒在读和想读的作品。</p>
          </fieldset>
          {!!extra.pauses.length && (
            <details className="extra-fields">
              <summary>休刊与复刊记录</summary>
              <ul>
                {extra.pauses
                  .slice()
                  .reverse()
                  .map((p, i) => (
                    <li key={i}>
                      {p.day} · {p.paused ? "休刊" : "结束休刊"}
                    </li>
                  ))}
              </ul>
            </details>
          )}
        </div>
        <footer className="modal-foot reading-footer">
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button type="button" className="btn neutral ml-auto" onClick={close} disabled={busy}>
            取消
          </button>
          <button className="btn primary" disabled={lock}>
            保存设置
          </button>
        </footer>
      </form>
    </Modal>
  );
}
type Row = { book: Book; p: Plan };
export function ReadingCenter({
  books,
  today,
  open,
  kind,
}: {
  books: Book[];
  today: string;
  open: (type: "plan" | "progress", book: Book) => void;
  kind: Book["kind"];
}) {
  const [view, setView] = useState("all");
  const rows = useMemo(
    () =>
      books
        .map((book) => ({ book, p: readingPlan(book, today) }))
        .sort(
          (a, b) =>
            Number(b.p.notify) - Number(a.p.notify) ||
            Number(b.p.ready) - Number(a.p.ready) ||
            (a.p.next ?? "z").localeCompare(b.p.next ?? "z") ||
            b.book.updatedAt.localeCompare(a.book.updatedAt),
        ),
    [books, today],
  );
  const end = new Date(today);
  end.setUTCDate(end.getUTCDate() + ((7 - end.getUTCDay()) % 7));
  const sunday = end.toISOString().slice(0, 10);
  const filters: { id: string; label: string; show: (row: Row) => boolean }[] = [
    { id: "all", label: "全部", show: () => true },
    { id: "queue", label: "待读", show: ({ p }) => p.active && p.ready },
    { id: "growing", label: "养书中", show: ({ p }) => !!p.goal && !p.ready },
    { id: "today", label: "今日更新", show: ({ p }) => !p.quiet && (p.dueToday || p.updatedToday) },
    { id: "week", label: "本周余下", show: ({ p }) => !p.quiet && !!p.next && p.next <= sunday },
    { id: "hiatus", label: "休刊中", show: ({ book }) => book.publication === "hiatus" },
    { id: "finished", label: "已完结", show: ({ book }) => book.publication === "finished" },
  ];
  const filtered = rows.filter(filters.find((f) => f.id === view)!.show);
  return (
    <section className="serial-center">
      <p className="hint">
        {kind === "manga"
          ? "设置更新日，记录最新话数，追更更轻松。"
          : "设个积攒目标，等故事攒够了再读。"}{" "}
        日历按北京时间推算。
      </p>
      <div className="serial-chips">
        {filters.map((f) => (
          <button key={f.id} aria-pressed={f.id === view} onClick={() => setView(f.id)}>
            {f.label} <b>{rows.filter(f.show).length}</b>
          </button>
        ))}
      </div>
      {!filtered.length ? (
        <div className="empty">
          这里还没有作品。
          <button className="text-button" onClick={() => setView("all")}>
            查看全部
          </button>
        </div>
      ) : (
        <WindowedGrid count={filtered.length}>
          {(i) => {
            const { book, p } = filtered[i];
            const unit = unitOf(book);
            const paused = book.publication === "hiatus";
            return (
              <article
                key={book.id}
                className="entry-card serial-item"
                aria-label={book.title + " 追更"}
              >
                <div className="serial-heading">
                  <h3>{book.title}</h3>
                  <span data-active={p.notify}>
                    {paused ? <Pause size={14} /> : <CalendarDays size={14} />}
                    {when(book, p)}
                  </span>
                </div>
                <p>
                  已读 {book.chapter} {unit}
                  {!p.quiet && (
                    <>
                      {" "}
                      ·{" "}
                      {book.publication === "finished" && book.totalChapters
                        ? "全 " + book.totalChapters + " " + unit
                        : book.latestChapter == null
                          ? "最新进度待补录"
                          : "更新至 " + book.latestChapter + " " + unit}
                    </>
                  )}
                </p>
                {p.goal !== null ? (
                  <section className="serial-progress">
                    <strong>
                      {p.ready ? <Check size={16} /> : <Sprout size={16} />}
                      {p.ready ? "已攒够" : p.words ? "预计积攒" : "已积攒"}{" "}
                      {p.amount === null ? "—" : format(p.amount)} / {format(p.goal)}{" "}
                      {p.words ? "字（估算）" : unit}
                    </strong>
                    <progress
                      aria-label="积攒目标完成度"
                      value={Math.min(p.amount ?? 0, p.goal)}
                      max={p.goal}
                    />
                    {!p.ready && (
                      <small>
                        {p.eta
                          ? "预计 " + p.eta + " 达标"
                          : p.unread === null
                            ? "请先补录最新进度"
                            : paused
                              ? "休刊期间暂停推算"
                              : "暂无达标日期"}
                      </small>
                    )}
                  </section>
                ) : p.unread !== null ? (
                  <strong>{p.unread ? "攒了 " + p.unread + " " + unit : "已追平"}</strong>
                ) : null}
                {book.extra?.checkCatalog && p.active && !p.quiet && (
                  <CatalogHint
                    key={book.id}
                    book={book}
                    automatic
                    minimum={Math.max(book.chapter, book.latestChapter ?? 0)}
                    preview
                    accept={() => open("plan", book)}
                  />
                )}
                <div className="serial-tools">
                  <button
                    className="reading-link"
                    onClick={() => open("plan", book)}
                    aria-label={"追更设置 " + book.title}
                  >
                    追更与养书
                    <ChevronRight size={14} />
                  </button>
                  <ReadLink book={book} />
                  <button
                    className="btn small neutral"
                    onClick={() => open("progress", book)}
                    aria-label={"记进度 " + book.title}
                  >
                    记进度
                  </button>
                </div>
              </article>
            );
          }}
        </WindowedGrid>
      )}
    </section>
  );
}
