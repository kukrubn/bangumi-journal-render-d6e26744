"use client";

import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { ArrowRight, CircleStop, Pause, Play, Timer } from "lucide-react";
import type { Book } from "@/lib/domain/reading";
import { operationId } from "@/lib/client";
import {
  clockText,
  elapsedTime,
  focusDuration,
  goalKey,
  isFinished,
  parseClocks,
  readGoal,
  sessionSummary,
  setClock,
  timerEvent,
  timerKey,
  updateClock,
  type ReadingClock,
  type TimerCommand,
} from "@/lib/domain/reading-timer";
import "./reading-timer.css";

function subscribe(notify: () => void) {
  window.addEventListener("storage", notify);
  window.addEventListener(timerEvent, notify);
  return () => {
    window.removeEventListener("storage", notify);
    window.removeEventListener(timerEvent, notify);
  };
}
function snapshot(ownerId: string) {
  try {
    return localStorage.getItem(timerKey(ownerId));
  } catch {
    return null;
  }
}
function storeTimers(ownerId: string, next: ReadingClock[]) {
  if (next.length) localStorage.setItem(timerKey(ownerId), JSON.stringify(next));
  else localStorage.removeItem(timerKey(ownerId));
  window.dispatchEvent(new Event(timerEvent));
}

export function forgetTimer(ownerId: string, bookId: string) {
  const latest = parseClocks(snapshot(ownerId));
  if (!latest.some((clock) => clock.bookId === bookId)) return;
  try {
    storeTimers(
      ownerId,
      latest.filter((clock) => clock.bookId !== bookId),
    );
  } catch {
    // A device storage failure must not fail an already committed book deletion.
  }
}

function useClocks(ownerId: string) {
  const raw = useSyncExternalStore(
    subscribe,
    () => snapshot(ownerId),
    () => null,
  );
  return useMemo(() => parseClocks(raw), [raw]);
}
function useNow(ticking: boolean) {
  const [, refresh] = useState(0);
  useEffect(() => {
    if (!ticking) return;
    const tick = () => refresh((n) => n + 1);
    const handle = window.setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(handle);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [ticking]);
  return Date.now();
}

export function useReadingTimer(ownerId: string, bookId: string) {
  const clocks = useClocks(ownerId);
  const clock = clocks.find((c) => c.bookId === bookId);
  const [error, setError] = useState("");
  const [manual, setManual] = useState({ id: "", value: "0" });
  const now = useNow(!!clock && clock.startedAt !== null && !isFinished(clock, Date.now()));
  const finished = !!clock && isFinished(clock, now);
  const active = !!clock && !finished;
  const elapsed = clock ? elapsedTime(clock, now) : 0;
  const minutes =
    manual.id === (clock?.id ?? "") ? manual.value : String(Math.round(elapsed / 60000));
  function persist(next?: ReadingClock) {
    const latest = parseClocks(snapshot(ownerId));
    const previous = latest.find((c) => c.bookId === bookId);
    // A late save acknowledgement must not delete a replacement clock from another tab.
    if (JSON.stringify(previous) !== JSON.stringify(clock)) {
      window.dispatchEvent(new Event(timerEvent));
      setError("本机另一窗口已调整计时，请核对。");
      return;
    }
    try {
      const changed = next
        ? setClock(latest, next, Date.now())
        : latest.filter((c) => c.bookId !== bookId);
      storeTimers(ownerId, changed);
      setError("");
      setManual({ id: "", value: "0" });
    } catch {
      setError("本机无法存储计时，请手动填写阅读分钟。");
    }
  }
  return {
    clock,
    elapsed,
    finished,
    active,
    minutes,
    error,
    edit: (value: string) => setManual({ id: clock?.id ?? "", value }),
    start: (focus: boolean) =>
      persist({
        bookId,
        id: operationId(),
        startedAt: Date.now(),
        elapsed: 0,
        focus,
        finished: false,
      }),
    change: (cmd: TimerCommand) => clock && persist(updateClock(clock, cmd, Date.now())),
    clear: () => {
      if (clock) persist();
    },
    anotherRunning: clocks.some(
      (c) => c.bookId !== bookId && c.startedAt !== null && !isFinished(c, now),
    ),
  };
}

export function PendingTimer({
  ownerId,
  books,
  open,
}: {
  ownerId: string;
  books: Book[];
  open: (book: Book) => void;
}) {
  const clocks = useClocks(ownerId);
  const timers = clocks.flatMap((clock) => {
    const book = books.find((b) => b.id === clock.bookId);
    return book ? [{ clock, book }] : [];
  });
  const now = useNow(
    timers.some(({ clock }) => clock.startedAt !== null && !isFinished(clock, Date.now())),
  );
  if (!timers.length) return null;
  return (
    <div className="timer-pending">
      {timers.map(({ clock, book }) => (
        <button type="button" key={book.id} onClick={() => open(book)}>
          <Timer size={17} />
          <span>{book.title}</span>
          <small>
            {isFinished(clock, now) ? "待保存" : clock.startedAt === null ? "已暂停" : "计时中"}
          </small>
          <strong>{clockText(elapsedTime(clock, now))}</strong>
          <ArrowRight size={16} />
        </button>
      ))}
    </div>
  );
}

function DailyGoal({ ownerId }: { ownerId: string }) {
  const goal = useSyncExternalStore(
    subscribe,
    () => readGoal(ownerId),
    () => 0,
  );
  const [error, setError] = useState(false);
  return (
    <label>
      每日阅读目标
      <select
        value={goal}
        onChange={(e) => {
          try {
            localStorage.setItem(goalKey(ownerId), e.target.value);
            window.dispatchEvent(new Event(timerEvent));
            setError(false);
          } catch {
            setError(true);
          }
        }}
      >
        <option value="0">暂不设置</option>
        {[10, 15, 20, 25, 30, 45, 60, 90, 120].map((n) => (
          <option key={n} value={n}>
            {n} 分钟
          </option>
        ))}
      </select>
      {error && <small role="alert">本机无法保存目标。</small>}
    </label>
  );
}

export function ReadingTimer({
  ownerId,
  timer,
  disabled,
  children,
}: {
  ownerId: string;
  timer: ReturnType<typeof useReadingTimer>;
  disabled: boolean;
  children: ReactNode;
}) {
  const [focus, setFocus] = useState(false);
  const { clock, elapsed, active, finished, error, minutes } = timer;
  const countdown = !!clock?.focus && active;
  const complete = clock?.focus && elapsed === focusDuration;
  const paused = clock?.startedAt === null;
  return (
    <section className="reader-clock" aria-label="阅读计时">
      {!clock && (
        <div className="reader-clock-mode" role="group" aria-label="计时模式">
          <button type="button" aria-pressed={!focus} onClick={() => setFocus(false)}>
            自由计时
          </button>
          <button type="button" aria-pressed={focus} onClick={() => setFocus(true)}>
            番茄钟 · 25 分钟
          </button>
        </div>
      )}
      {clock && (
        <div className="reader-clock-face">
          <span role="status">
            {complete
              ? "番茄钟已完成"
              : finished
                ? "本次计时已结束"
                : paused
                  ? "已暂停"
                  : countdown
                    ? "专注倒计时"
                    : "正在阅读"}
          </span>
          <strong role="timer">
            {clockText(countdown ? Math.ceil((focusDuration - elapsed) / 1000) * 1000 : elapsed)}
          </strong>
        </div>
      )}
      <div className="reading-session">
        {!clock && (
          <button
            type="button"
            className="btn primary"
            disabled={disabled || !!Number(minutes)}
            onClick={() => timer.start(focus)}
          >
            <Play size={15} />
            开始计时
          </button>
        )}
        {active && (
          <>
            <button
              type="button"
              className="btn neutral"
              disabled={disabled}
              onClick={() => timer.change(paused ? "resume" : "pause")}
            >
              {paused ? <Play size={15} /> : <Pause size={15} />}
              {paused ? "继续计时" : "暂停"}
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={disabled}
              onClick={() => timer.change("finish")}
            >
              <CircleStop size={15} />
              结束阅读
            </button>
          </>
        )}
        {finished && (
          <button
            className="text-button"
            type="button"
            disabled={disabled}
            onClick={() => {
              if (window.confirm("放弃这次计时？已保存的进度会保留。")) timer.clear();
            }}
          >
            放弃计时
          </button>
        )}
        {children}
      </div>
      <p className="hint">
        {finished
          ? "时长按分钟四舍五入，保存前可在下方校正。"
          : active
            ? "关闭窗口或切到站外仍会保留本机计时，回书架点计时条可恢复。"
            : Number(minutes)
              ? "已填写手动时长，清空后可开始计时。"
              : timer.anotherRunning
                ? "开始后，本机正在计时的其他作品会暂停。"
                : focus
                  ? "到时自动停止，返回即可查看本次总结。"
                  : "也可以直接填写下方进度。"}
      </p>
      <details>
        <summary>计时设置</summary>
        <DailyGoal ownerId={ownerId} />
        <p className="hint">目标仅保存在本机，按北京时间汇总所有书籍每天新增的分钟数。</p>
      </details>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

export function SessionSummary({
  book,
  chapter,
  minutes,
  words,
  average,
}: {
  book: Book;
  chapter: number;
  minutes: number;
  words: number;
  average: number | null;
}) {
  const { chapters, estimate, speed } = sessionSummary(
    book.chapter,
    chapter,
    minutes,
    words,
    average,
  );
  const approximate = !words && estimate > 0;
  return (
    <section className="reader-totals" aria-label="本次阅读总结">
      <strong>本次阅读总结</strong>
      <div>
        <span>{minutes} 分钟</span>
        <span>
          {chapters} {book.kind === "manga" ? "话" : "章"}
        </span>
        {(!!words || !!estimate) && (
          <span>
            {approximate ? "约 " : ""}
            {(words || estimate).toLocaleString("zh-CN")} 字
          </span>
        )}
        {speed !== null && (
          <span>
            {approximate ? "约 " : ""}
            {speed.toLocaleString("zh-CN")} 字/分钟
          </span>
        )}
      </div>
      {approximate && <p className="hint">按每章 {average} 字估算。仅实填字数会计入统计。</p>}
    </section>
  );
}
