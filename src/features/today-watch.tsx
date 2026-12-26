import { useMemo, useState } from "react";
import { CalendarDays, Clock3, Dices, Play } from "lucide-react";
import { title, type Entry } from "@/lib/domain/library";
import { playableUrl, type JournalIndex } from "@/lib/domain/journal";
import { drawPick, pickLists, watchPlan, type Pick, type PlanItem } from "@/lib/domain/today";
import { Cover } from "./cover";
import "./today-watch.css";

type Props = {
  board: Pick[];
  index: JournalIndex;
  today: string;
  minutes?: number;
  busy: Set<string>;
  pending: Record<string, string>;
  plus: (entry: Entry) => Promise<void>;
  openLinks: (entry: Entry) => void;
};
const categories = {
  highlights: "推荐",
  resume: "继续观看",
  updates: "今日更新",
  backlog: "适合补番",
};
type Mode = keyof typeof categories | "time" | "draw";

const range = ({ entry, count }: PlanItem) => {
  const n = entry.watched_episodes;
  return "第 " + (n + 1) + (count > 1 ? "–" + (n + count) : "") + " 集";
};

export function TodayWatch({
  board,
  index,
  today,
  minutes = 24,
  busy,
  pending,
  plus,
  openLinks,
}: Props) {
  const [mode, setMode] = useState<Mode>("highlights");
  const [randomId, setRandomId] = useState<string>();
  const [budget, setBudget] = useState("60");
  const [limit, setLimit] = useState(6);
  const lists = useMemo(() => pickLists(board), [board]);
  const plan = useMemo(
    () => (mode === "time" ? watchPlan(lists.ready, index, today, Number(budget), minutes) : []),
    [lists.ready, index, today, budget, minutes, mode],
  );
  if (!lists.updates.length && !lists.ready.length) return null;
  const change = (next: Mode) => {
    setMode(next);
    setLimit(6);
  };
  const random = () => {
    setRandomId(drawPick(lists.ready, randomId)?.entry.id);
    change("draw");
  };
  const picks: (Pick | PlanItem)[] =
    mode === "time"
      ? plan
      : mode === "draw"
        ? lists.ready.filter((p) => p.entry.id === randomId)
        : mode === "highlights" && !lists.highlights.length
          ? (lists.ready.length ? lists.ready : lists.updates).slice(0, 3)
          : lists[mode];
  const valid = Number.isInteger(Number(budget)) && Number(budget) >= 1 && Number(budget) <= 1440;
  const empty = {
    highlights: "",
    resume: "暂时没有可以继续看的番剧。",
    updates: "今天暂无更新。",
    backlog: "攒满两集的番剧会显示在这里。",
    time: valid ? "没有合适的剧集，可以增加空闲时间再试。" : "请输入 1 到 1440 的整数分钟数。",
    draw: lists.ready.length ? "这部番已追平，试试再抽一部。" : "今天的番剧已追平。",
  };
  return (
    <section className="today-watch" aria-labelledby="today-watch-heading">
      <div className="today-head">
        <h2 id="today-watch-heading">
          <CalendarDays size={19} />
          今天看什么
        </h2>
        <button type="button" onClick={random} disabled={!lists.ready.length}>
          <Dices size={17} />
          {mode === "draw" ? "再抽一部" : "随机选番"}
        </button>
      </div>
      <div className="today-switch" role="group" aria-label="选番方式">
        {(Object.keys(categories) as (keyof typeof categories)[]).map((key) => (
          <button key={key} type="button" aria-pressed={mode === key} onClick={() => change(key)}>
            {categories[key]}
            {key === "updates" && lists.updates.length > 0 ? " " + lists.updates.length : ""}
          </button>
        ))}
        <button type="button" aria-pressed={mode === "time"} onClick={() => change("time")}>
          <Clock3 size={15} />
          按时间安排
        </button>
      </div>
      {mode === "time" && (
        <div className="today-time">
          <label>
            空闲时间
            <input
              aria-label="空闲分钟数"
              type="number"
              min="1"
              max="1440"
              inputMode="numeric"
              value={budget}
              onChange={(e) => {
                setBudget(e.target.value);
                setLimit(6);
              }}
              aria-invalid={!valid}
            />
            分钟
          </label>
          {plan.length > 0 && (
            <strong role="status">
              接下来可看 {plan.reduce((n, p) => n + p.count, 0)} 集，约{" "}
              {Math.ceil(plan.reduce((n, p) => n + p.seconds, 0) / 60)} 分钟
            </strong>
          )}
          <small>优先使用分集片长，其次为本番平均片长，缺少资料时按每集 {minutes} 分钟估算。</small>
        </div>
      )}
      {!picks.length && (
        <p role="status" className="today-empty">
          {empty[mode]}
        </p>
      )}
      <ul key={mode} className={mode === "highlights" ? "today-strip" : ""}>
        {picks.slice(0, limit).map((pick) => {
          const { entry, reason, backlog, playable } = pick;
          const label = title(entry);
          const link = index.links[entry.id]?.map((item) => playableUrl(item.url)).find(Boolean);
          return (
            <li key={entry.id}>
              <div className="today-cover">
                <Cover url={entry.cover_url} name={label} />
              </div>
              <div className="today-detail">
                <span className="today-reason">
                  {"count" in pick
                    ? (pick.estimated || pick.basis === "estimated" ? "预计放送 · " : "") +
                      range(pick) +
                      " · " +
                      (pick.approximate ? "预计 " : "") +
                      Math.ceil(pick.seconds / 60) +
                      " 分钟"
                    : (mode === "resume" ? "接着看" : reason) + (backlog ? " · " + backlog : "")}
                </span>
                <h3 title={label}>{label}</h3>
                <small>
                  {entry.watched_episodes
                    ? "上次看到第 " + entry.watched_episodes + " 集"
                    : "还没开始看"}
                </small>
                {playable ? (
                  <div className="today-actions">
                    {link ? (
                      <a
                        href={link}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={"去看 " + label}
                      >
                        <Play size={13} /> 去看
                      </a>
                    ) : (
                      <button type="button" onClick={() => openLinks(entry)}>
                        添加播放链接
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy.has(entry.id)}
                      aria-label={"今日推荐进度加一 " + label}
                      onClick={() => void plus(entry)}
                    >
                      {pending[entry.id] ? "重试" : "+1"}
                    </button>
                  </div>
                ) : (
                  <p className="today-reason">
                    {pick.basis === "minimum" ? "待核对放送进度" : "已追平"}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {picks.length > limit && (
        <button
          className="btn neutral today-more"
          type="button"
          onClick={() => setLimit(limit + 12)}
        >
          显示更多（还有 {picks.length - limit} 部）
        </button>
      )}
    </section>
  );
}
