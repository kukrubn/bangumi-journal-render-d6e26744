"use client";
import { useMemo, useState } from "react";
import { CalendarDays, CalendarRange, ChevronLeft, ChevronRight, NotebookPen } from "lucide-react";
import { title, type Entry } from "@/lib/domain/library";
import type { JournalIndex } from "@/lib/domain/journal";
import { monthGrid, monthStart, watchDays } from "@/lib/domain/watch-calendar";
import { Cover } from "./cover";
import { WeekCalendar } from "./week-calendar";
import type { Recording } from "./episodes";
import "./watch-calendar.css";

type CalendarProps = {
  entries: Entry[];
  index: JournalIndex;
  today: string;
  open: (entry: Entry, noteId?: string) => void;
  record: (options: Recording) => void;
  write: (entry: Entry, n: number) => void;
};

export function CalendarViews(props: CalendarProps) {
  const [monthly, setMonthly] = useState(false);
  return (
    <>
      <div className="tabs calendar-tabs" role="group" aria-label="日历视图">
        <button aria-pressed={!monthly} onClick={() => setMonthly(false)}>
          <CalendarRange size={16} />放送周表
        </button>
        <button aria-pressed={monthly} onClick={() => setMonthly(true)}>
          <CalendarDays size={16} />追番月历
        </button>
      </div>
      {monthly ? <WatchCalendar {...props} /> : <WeekCalendar {...props} />}
    </>
  );
}

function WatchCalendar({ entries, index, today, open, record, write }: CalendarProps) {
  const [target, setTarget] = useState("");
  const entry = entries.find(e => e.id === target) ?? entries[0];
  const days = useMemo(() => watchDays(entries, index), [entries, index]);
  const [choice, setChoice] = useState<string | null>(null);
  const selected = choice ?? today;
  const { leading, dates } = monthGrid(selected);
  const watched = days.get(selected) ?? [];
  const monthTotal = dates.reduce((sum, date) => sum + (days.get(date)?.length ?? 0), 0);

  function moveMonth(offset: number) {
    const first = monthStart(selected, offset);
    if (first === monthStart(today)) {
      setChoice(null);
      return;
    }
    setChoice(monthGrid(first).dates.findLast(date => days.has(date)) ?? first);
  }

  return (
    <section aria-label="追番月历">
      <div className="week-heading">
        <div>
          <h1>追番月历</h1>
          <p>按上海日期回顾分集记录，选择日期即可补录。</p>
        </div>
      </div>
      <div className="watch-month-layout">
        <section className="watch-month-card" aria-labelledby="watch-month-title">
          <header className="watch-month-head">
            <div>
              <h2 id="watch-month-title">{selected.slice(0, 4)} 年 {Number(selected.slice(5, 7))} 月</h2>
              <p>本月记录 {monthTotal} 集</p>
            </div>
            <div className="week-controls">
              <button className="icon-btn" aria-label="上个月" onClick={() => moveMonth(-1)}>
                <ChevronLeft size={18} />
              </button>
              <button className="text-button" onClick={() => setChoice(null)}>今天</button>
              <button className="icon-btn" aria-label="下个月" onClick={() => moveMonth(1)}>
                <ChevronRight size={18} />
              </button>
            </div>
          </header>
          <div className="watch-month-grid" role="group" aria-label="选择观看日期">
            {Array.from("一二三四五六日", label => <span className="watch-weekday" key={label}>周{label}</span>)}
            {dates.map((date, i) => {
              const count = days.get(date)?.length ?? 0;
              return (
                <button
                  key={date}
                  className="watch-month-day"
                  style={i === 0 ? { gridColumnStart: leading + 1 } : undefined}
                  aria-label={date + "，" + (count ? "看完 " + count + " 集" : "无观看记录")}
                  aria-pressed={date === selected}
                  aria-current={date === today ? "date" : undefined}
                  onClick={() => setChoice(date)}
                >
                  <time dateTime={date}>{i + 1}</time>
                  {count > 0 && <small>{count}集</small>}
                </button>
              );
            })}
          </div>
        </section>
        <section className="watch-month-card watch-day-detail" aria-labelledby="watch-day-title">
          <header aria-live="polite">
            <h2 id="watch-day-title">{Number(selected.slice(5, 7))} 月 {Number(selected.slice(8))} 日</h2>
            <p>{watched.length ? "看完 " + watched.length + " 集" : "当天还没有观看记录"}</p>
          </header>
          {entry && selected <= today && selected >= "1900-01-01" && <div className="month-record">
            <select aria-label="选择补录番剧" value={entry.id} onChange={e => setTarget(e.target.value)}>
              {entries.map(e => <option key={e.id} value={e.id}>{title(e)}</option>)}
            </select>
            <button className="btn neutral" onClick={() => record({ entry, mode:entry.watched_episodes ? "history" : "advance", day:selected })}>
              补录观看
            </button>
          </div>}
          {watched.length > 0 && (
            <ul>
              {watched.map(({ entry, event, reviews }) => (
                <li key={event.id}>
                  <span className="slot-cover"><Cover url={entry.cover_url} name={title(entry)} /></span>
                  <div>
                    <strong>{title(entry)}</strong>
                    <p>第 {event.episode_number} 集</p>
                    <button className="episode-date" onClick={() => record({entry, mode:"correct", event})}>修改日期</button>
                    <button className="watch-note-link" onClick={() => write(entry,event.episode_number)}>写短评</button>
                    {reviews.map((note, i) => (
                      <button className="watch-note-link" key={note.id}
                        aria-label={title(entry) + "第 " + event.episode_number + " 集短评" + (reviews.length > 1 ? " " + (i + 1) : "")}
                        onClick={() => open(entry, note.id)}>
                        <NotebookPen size={14} />查看短评{reviews.length > 1 && " " + (i + 1)}
                      </button>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </section>
  );
}
