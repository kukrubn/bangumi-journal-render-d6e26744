"use client";

import { useMemo, useState } from "react";
import { BookOpen, CalendarDays, ChevronDown, Clapperboard, PanelsTopLeft } from "lucide-react";
import { Modal } from "@/components/ui/dialog";
import { shanghaiDay } from "@/lib/domain/library";
import { durationText, type Distribution } from "@/lib/domain/dashboard";
import type { WatchEvent } from "@/lib/domain/journal";
import type { Book, ReadingKind, ReadingStatus } from "@/lib/domain/reading";
import {
  activityDays,
  readingLabels,
  readingSummary,
  yearActivity,
  type Activity,
} from "@/lib/domain/reading-stats";
import "./reading-stats.css";

type Month = ReturnType<typeof yearActivity>["months"][number];
const format = (n: number) => n.toLocaleString("zh-CN");
const media = { manga: "漫画", novel: "小说" };

function increments(activity: Activity) {
  const labels = activity.episodes ? ["番剧 " + format(activity.episodes) + " 集"] : [];
  for (const kind of ["manga", "novel"] as const) {
    const { chapters, volumes, words, minutes } = activity[kind];
    const units = [
      chapters && format(chapters) + (kind === "manga" ? " 话" : " 章"),
      volumes && format(volumes) + " 卷",
      words && format(words) + " 字",
      minutes && durationText(1, minutes),
    ].filter(Boolean);
    if (units.length) labels.push(media[kind] + " " + units.join(" / "));
  }
  return labels;
}

// Each month is one large tap target. Group cells by intensity to avoid
// hundreds of tiny focusable buttons and keep the overview readable on phones.
function MonthMap({ month }: { month: Month }) {
  const paths = ["", "", "", ""];
  month.heat.forEach((level, i) => {
    const position = month.leading + i;
    paths[level] += "M" + (position % 7) * 10 + " " + Math.floor(position / 7) * 10 + "h8v8h-8z";
  });
  return (
    <svg viewBox="0 0 68 58" aria-hidden="true">
      {paths.map((d, level) => d && <path key={level} data-heat={level} d={d} />)}
    </svg>
  );
}

function Ranking({ title, rows }: { title: string; rows: Distribution }) {
  const [all, setAll] = useState(false);
  return (
    <section>
      <h4>{title}</h4>
      {rows.length ? (
        <ul className="rank-chart">
          {(all ? rows : rows.slice(0, 5)).map((row) => (
            <li key={row.name}>
              <span>{row.name}</span>
              <i aria-hidden="true">
                <b style={{ width: (100 * row.count) / rows[0].count + "%" }} />
              </i>
              <strong>{format(row.count)} 部</strong>
            </li>
          ))}
        </ul>
      ) : (
        <p>尚未填写{title === "作者偏好" ? "作者" : "标签"}</p>
      )}
      {rows.length > 5 && (
        <button
          type="button"
          className="text-button"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all ? "收起" : "查看全部 " + format(rows.length) + " 项"}
        </button>
      )}
    </section>
  );
}

function BookReport({ books, kind }: { books: Book[]; kind: ReadingKind }) {
  const stats = useMemo(() => readingSummary(books, kind), [books, kind]);
  const max = Math.max(1, ...stats.ratings.map((r) => r.count));
  return (
    <section className="reading-report" aria-label={media[kind] + "统计"}>
      <h3>{media[kind]}书架 · 全部年份</h3>
      {!stats.count ? (
        <p>还没有收藏{media[kind]}。添加作品后可查看阅读进度、评分和作者偏好。</p>
      ) : (
        <>
          <dl className="reading-metrics">
            <div>
              <dt>阅读进度</dt>
              <dd>
                {format(stats.chapters)} {kind === "manga" ? "话" : "章"}
              </dd>
            </div>
            <div>
              <dt>分卷进度</dt>
              <dd>{format(stats.volumes)} 卷</dd>
            </div>
            <div>
              <dt>已记时长</dt>
              <dd>{durationText(1, stats.minutes)}</dd>
            </div>
            <div>
              <dt>已读字数</dt>
              <dd>{format(stats.words)} 字</dd>
            </div>
          </dl>
          <p>按书架当前进度汇总。卷与章节分别统计，时长包含计时和手动记录。</p>
          <dl className="reading-statuses">
            {(Object.keys(readingLabels) as ReadingStatus[]).map((status) => (
              <div key={status}>
                <dt>{readingLabels[status]}</dt>
                <dd>{format(stats.statuses[status])}</dd>
              </div>
            ))}
          </dl>
          <div className="reading-distribution">
            <Ranking title="类型分布" rows={stats.formats} />
            <section>
              <h4>个人评分</h4>
              <p>
                {stats.average !== null && "均分 " + stats.average.toFixed(1) + " · "}
                未评分 {format(stats.unrated)} 部
              </p>
              {stats.average !== null && (
                <ol className="reading-ratings" aria-label="评分分布">
                  {stats.ratings.map(({ name, count }) => (
                    <li key={name} aria-label={name + " 分，" + count + " 部"}>
                      <strong>{count || ""}</strong>
                      <i style={{ height: (4 * count) / max + "rem" }} />
                      {name}
                    </li>
                  ))}
                </ol>
              )}
            </section>
            <Ranking title="作者偏好" rows={stats.authors} />
            <Ranking title="常用标签" rows={stats.tags} />
          </div>
        </>
      )}
    </section>
  );
}

export function ReadingStats({
  books,
  events,
  animeCount,
}: {
  books: Book[];
  events: WatchEvent[];
  animeCount: number;
}) {
  const current = shanghaiDay().slice(0, 4);
  const [picked, setYear] = useState(current);
  const [month, setMonth] = useState<number | null>(null);
  const [detail, setDetail] = useState<ReadingKind | null>(null);
  const days = useMemo(() => activityDays(books, events), [books, events]);
  const years = useMemo(() => {
    const available = new Set([current]);
    for (const day of days.keys()) available.add(day.slice(0, 4));
    return [...available].sort().reverse();
  }, [current, days]);
  const year = years.includes(picked) ? picked : current;
  const report = useMemo(() => yearActivity(days, year), [days, year]);
  const selected = month === null ? null : report.months[month - 1];
  const manga = books.filter((book) => book.kind === "manga").length;
  return (
    <section className="reading-stats dash-panel" aria-label="兴趣足迹">
      <header>
        <h2>
          <CalendarDays size={19} aria-hidden="true" />
          兴趣足迹
        </h2>
        <select aria-label="足迹年份" value={year} onChange={(e) => setYear(e.target.value)}>
          {years.map((y) => (
            <option key={y} value={y}>
              {y} 年
            </option>
          ))}
        </select>
      </header>
      <p className="reading-year-summary">
        活跃 <strong>{report.active}</strong> 天　最长连续 <strong>{report.longest}</strong> 天
      </p>
      <div className="reading-months" role="group" aria-label="年度活动热力图">
        {report.months.map((m) => (
          <button
            key={m.number}
            type="button"
            aria-haspopup="dialog"
            aria-label={year + " 年 " + m.number + " 月，活跃 " + m.records.length + " 天"}
            onClick={() => setMonth(m.number)}
          >
            <MonthMap month={m} />
            {m.number}月
          </button>
        ))}
      </div>
      <div className="reading-legend">
        <span>选月份查看每日记录</span>
        <span>
          每日作品数 <i data-heat="1" />1 <i data-heat="2" />2 <i data-heat="3" />
          3+
        </span>
      </div>
      <p className="reading-year-log">
        {report.active
          ? year + " 年记录 · " + increments(report.total).join(" · ")
          : "本年还没有活动。记录观看或阅读后，日期格会亮起。"}
      </p>
      <div className="reading-report-toggle">
        <span>
          <Clapperboard size={16} />
          番剧 {format(animeCount)} 部
        </span>
        {(["manga", "novel"] as const).map((kind) => (
          <button
            key={kind}
            type="button"
            aria-pressed={detail === kind}
            aria-expanded={detail === kind}
            aria-label={media[kind] + "统计"}
            onClick={() => setDetail(detail === kind ? null : kind)}
          >
            {kind === "manga" ? <PanelsTopLeft size={16} /> : <BookOpen size={16} />}
            {media[kind]}统计 <b>{format(kind === "manga" ? manga : books.length - manga)}</b>
            <ChevronDown size={15} />
          </button>
        ))}
      </div>
      {detail && <BookReport key={detail} books={books} kind={detail} />}
      {selected && (
        <Modal
          title={year + " 年 " + selected.number + " 月"}
          onClose={() => setMonth(null)}
          description={"活跃 " + selected.records.length + " 天，按北京时间统计"}
        >
          <div className="modal-body reading-month-body">
            <p>这里只展示当天新增的记录。初始进度与手动校正计入书架汇总。</p>
            {selected.records.length ? (
              <dl>
                {selected.records.map(({ day, activity }) => (
                  <div key={day}>
                    <dt>
                      <time dateTime={day}>{Number(day.slice(-2))} 日</time>
                    </dt>
                    <dd>
                      {increments(activity).map((label) => (
                        <span key={label}>{label}</span>
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p>本月暂无活动。</p>
            )}
          </div>
        </Modal>
      )}
    </section>
  );
}
