import { useMemo } from "react";
import { CalendarDays, Play } from "lucide-react";
import { title, type Entry } from "@/lib/domain/library";
import { playableUrl, type JournalIndex } from "@/lib/domain/journal";
import { todayPicks } from "@/lib/domain/today";
import { Cover } from "./cover";
import "./today-watch.css";

type Props = {
  entries: Entry[];
  index: JournalIndex;
  today: string;
  busy: Set<string>;
  pending: Record<string, string>;
  plus: (entry: Entry) => Promise<void>;
  openLinks: (entry: Entry) => void;
};
export function TodayWatch({ entries, index, today, busy, pending, plus, openLinks }: Props) {
  const picks = useMemo(() => todayPicks(entries, index, today), [entries, index, today]);
  if (!picks.length) return null;
  return (
    <section className="today-watch" aria-labelledby="today-watch-heading">
      <h2 id="today-watch-heading"><CalendarDays size={20} /> 今天看什么</h2>
      <ul>
        {picks.map(({ entry, reason, backlog }) => {
          const label = title(entry);
          const link = index.links[entry.id]?.map((item) => playableUrl(item.url)).find(Boolean);
          return (
            <li key={entry.id}>
              <div className="today-cover"><Cover url={entry.cover_url} name={label} /></div>
              <div className="today-detail">
                <span className="today-reason">{reason}{backlog && " · " + backlog}</span>
                <h3>{label}</h3>
                <small>{entry.watched_episodes ? "上次看到第 " + entry.watched_episodes + " 集" : "还没开始看"}</small>
                <div className="today-actions">
                  {link
                    ? <a href={link} target="_blank" rel="noopener noreferrer" aria-label={"去看 " + label}><Play size={13} /> 去看</a>
                    : <button type="button" onClick={() => openLinks(entry)}>添加播放链接</button>}
                  <button type="button" disabled={busy.has(entry.id)} aria-label={"今日推荐进度加一 " + label}
                    onClick={() => void plus(entry)}>{pending[entry.id] ? "重试" : "+1"}</button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
