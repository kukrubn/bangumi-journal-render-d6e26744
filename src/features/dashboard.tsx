"use client";
import { ReadingStats } from "./reading-stats";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
const RatingChart = lazy(() =>
  import("./rating-chart").catch(() => ({
    default: () => <p className="dash-empty">离线时可展开下方评分数量</p>,
  })),
);
import { Clock3, Clapperboard, Film } from "lucide-react";
import { request, message } from "@/lib/client";
import type { DashboardData } from "@/lib/domain/dashboard";
import { DurationRanking, DurationTotal } from "./duration-ranking";

export function Dashboard({ initial, live = false }: { initial: DashboardData; live?: boolean }) {
  const [local, setData] = useState(initial),
    [mode, setMode] = useState<"platforms" | "genres">("platforms");
  const [expanded, setExpanded] = useState(false),
    [warning, setWarning] = useState("");
  const reads = useRef(0);
  const refresh = useCallback(async () => {
    const seq = ++reads.current;
    try {
      const next = await request<DashboardData>("/api/dashboard");
      if (seq === reads.current) {
        setData(next);
        setWarning("");
      }
      return next;
    } catch (e) {
      if (seq === reads.current) setWarning(message(e));
      return null;
    }
  }, []);
  useEffect(() => {
    if (live) return;
    const visible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    window.addEventListener("focus", visible);
    window.addEventListener("online", visible);
    document.addEventListener("visibilitychange", visible);
    const timer = setInterval(visible, 45000);
    return () => {
      clearInterval(timer);
      ++reads.current;
      window.removeEventListener("focus", visible);
      window.removeEventListener("online", visible);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [refresh, live]);
  const data = live ? initial : local;
  const { stats, ranking } = data;
  const ranked = stats[mode];
  return (
    <section className="dashboard-page">
      <header className="dashboard-head">
        <h1>统计看板</h1>
      </header>
      <ReadingStats books={data.books??[]} events={data.events??[]} animeCount={data.stats.count} />
      <h2 className="text-lg font-bold">番剧统计</h2>
      {warning && (
        <div className="warn-line" role="alert">
          {warning}
          <button className="text-button" onClick={() => void refresh()}>
            重新加载
          </button>
        </div>
      )}
      <div className="dash-totals">
        <article className="dash-time">
          <span>
            <Clock3 size={17} />
            估算观看时长
          </span>
          <DurationTotal rows={ranking} watched={stats.episodes} />
        </article>
        <article>
          <span>
            <Clapperboard size={17} />
            累计观看
          </span>
          <strong>
            {stats.episodes.toLocaleString("zh-CN")} <small>集</small>
          </strong>
        </article>
        <article>
          <span>
            <Film size={17} />
            片单总数
          </span>
          <strong>
            {stats.count.toLocaleString("zh-CN")} <small>部</small>
          </strong>
        </article>
      </div>
      <DurationRanking rows={ranking} />
      <section className="dash-panel">
        <h2>观看状态</h2>
        <dl className="dash-states">
          {stats.states.map((row) => (
            <div key={row.name}>
              <dt>{row.name}</dt>
              <dd>
                {row.count} <small>部</small>
              </dd>
            </div>
          ))}
        </dl>
      </section>
      <div className="dash-charts">
        <section className="dash-panel">
          <div className="chart-head">
            <h2>类型分布</h2>
            <div className="dash-switch">
              {(["platforms", "genres"] as const).map((k) => (
                <button
                  key={k}
                  aria-pressed={mode === k}
                  onClick={() => {
                    setMode(k);
                    setExpanded(false);
                  }}
                >
                  {k === "platforms" ? "载体" : "题材"}
                </button>
              ))}
            </div>
          </div>
          {mode === "genres" && <p className="chart-note">一部番可计入多个维基题材。</p>}
          {ranked.length ? (
            <ul className="rank-chart">
              {(expanded ? ranked : ranked.slice(0, 8)).map((row) => (
                <li key={row.name}>
                  <span>{row.name}</span>
                  <i aria-hidden="true">
                    <b style={{ width: (row.count / ranked[0].count) * 100 + "%" }} />
                  </i>
                  <strong>{row.count} 部</strong>
                </li>
              ))}
            </ul>
          ) : (
            <p className="dash-empty">添加番剧后即可查看类型分布。</p>
          )}
          {ranked.length > 8 && (
            <button className="text-button" onClick={() => setExpanded(!expanded)}>
              {expanded ? "收起" : "查看全部 " + ranked.length + " 类"}
            </button>
          )}
        </section>
        <section className="dash-panel">
          <div className="chart-head">
            <h2>个人评分</h2>
            <span>未评分 {stats.unrated} 部</span>
          </div>
          {stats.count > stats.unrated ? (
            <>
              <div className="rating-plot">
                <Suspense fallback={<p role="status">正在绘制评分分布…</p>}>
                  <RatingChart ratings={stats.ratings} />
                </Suspense>
              </div>
              <details className="rating-table">
                <summary>查看各评分数量</summary>
                <dl>
                  {stats.ratings.map((r) => (
                    <div key={r.name}>
                      <dt>{r.name} 分</dt>
                      <dd>{r.count} 部</dd>
                    </div>
                  ))}
                </dl>
              </details>
            </>
          ) : (
            <p className="dash-empty">给番剧打分后，这里会显示 1–10 分的分布。</p>
          )}
        </section>
      </div>
    </section>
  );
}
