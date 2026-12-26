"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Bookmark, Check, ExternalLink, Play, Star } from "lucide-react";
import { Modal } from "@/components/ui/dialog";
import { message } from "@/lib/client";
import { AppError, shanghaiDay, title, watchLabels, type Entry } from "@/lib/domain/library";
import {
  discoverySorts,
  firstYear,
  selectSeason,
  type DiscoveryDetail,
  type DiscoveryItem,
  type DiscoverySort,
  type SeasonPage,
} from "@/lib/domain/discovery";
import { Cover } from "./cover";
import "./discovery.css";

type Props = {
  entries: Entry[];
  initialId?: number;
  collect: (id: number, status: "planned" | "watching") => Promise<Entry>;
  close: () => void;
  openEntry: (entry: Entry) => void;
};

const seasons = ["冬季", "春季", "夏季", "秋季"];
const number = new Intl.NumberFormat("zh-CN");

async function catalog<T>(query: string, signal: AbortSignal): Promise<T> {
  const res = await fetch("/api/guest/catalog/discovery?" + query, {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    cache: "no-store",
    redirect: "error",
    signal,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new AppError(res.status, data?.error || "番剧资料读取失败");
  return data;
}

function useSeason(year: number, quarter: number) {
  const [items, setItems] = useState<DiscoveryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [cachedAt, setCachedAt] = useState<number>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!year) return;
    const controller = new AbortController();
    setItems([]);
    setError("");
    setCachedAt(undefined);
    setLoading(true);
    const timer = setTimeout(async () => {
      const byId = new Map<number, DiscoveryItem>();
      const season = "year=" + year + "&quarter=" + quarter;
      const incomplete: number[] = [];
      let query = season;
      let month = quarter * 3 - 2;
      try {
        // Each month has an independent cursor. If one is unavailable, keep
        // the cards we already have and try the other months of this quarter.
        while (query) {
          let page: SeasonPage;
          try {
            page = await catalog(query, controller.signal);
          } catch (e) {
            if (controller.signal.aborted) return;
            if (!(e instanceof AppError) || e.status !== 502) throw e;
            incomplete.push(month);
            setError(incomplete.join("、") + " 月目录未加载完整。" + message(e));
            month++;
            query = month <= quarter * 3 ? season + "&month=" + month : "";
            continue;
          }
          if (controller.signal.aborted) return;
          const { data, next, cachedAt } = page;
          if (cachedAt !== undefined) setCachedAt((at) => Math.min(at ?? cachedAt, cachedAt));
          for (const item of data) byId.set(item.id, item);
          setItems(Array.from(byId.values()));
          if (!next) break;
          month = next.month;
          query = season + "&month=" + month + "&offset=" + next.offset;
        }
      } catch (e) {
        if (!controller.signal.aborted) setError(message(e));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [year, quarter, retry]);
  return { items, loading, error, cachedAt, reload: () => setRetry((n) => n + 1) };
}

function options(items: DiscoveryItem[], field: "studios" | "genres") {
  return [...new Set(items.flatMap((item) => item[field]))].sort((a, b) =>
    a.localeCompare(b, "zh"),
  );
}

function Detail({ id, actions }: { id: number; actions: (s: DiscoveryItem) => React.ReactNode }) {
  const [item, setItem] = useState<DiscoveryDetail>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    catalog<DiscoveryDetail>("id=" + id, controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setItem(data);
      },
      (e) => {
        if (!controller.signal.aborted) setError(message(e));
      },
    );
    return () => controller.abort();
  }, [id, retry]);

  if (error) return <Retry error={error} reload={() => setRetry((n) => n + 1)} />;
  if (!item)
    return (
      <p className="hint" role="status">
        正在读取 Bangumi 资料…
      </p>
    );
  const name = title(item);
  return (
    <article className="discover-detail">
      <div className="discover-intro">
        <div className="discover-poster">
          <Cover name={name} url={item.cover_url} />
        </div>
        <div>
          <h3>{name}</h3>
          {item.title_original && item.title_original !== name && <p>{item.title_original}</p>}
          <p className="discover-stars">
            <Star size={17} />
            <b>{item.score?.toFixed(1) ?? "暂无评分"}</b>
            {item.votes > 0 && number.format(item.votes) + " 人评分"}
          </p>
          <p>
            {[
              item.platform,
              item.date && item.date + " 首播",
              item.episodes && "全 " + item.episodes + " 集",
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <p>{number.format(item.popularity)} 人收藏</p>
        </div>
        {actions(item)}
      </div>
      {!!item.genres.length && (
        <ul className="discover-genres">
          {item.genres.map((g) => (
            <li key={g}>{g}</li>
          ))}
        </ul>
      )}
      {!!item.studios.length && (
        <p>
          <b>动画制作　</b>
          {item.studios.join("、")}
        </p>
      )}
      {!!item.directors.length && (
        <p>
          <b>导演　</b>
          {item.directors.join("、")}
        </p>
      )}
      <p className="discover-summary">{item.summary || "暂无简介"}</p>
      <a
        className="text-button"
        href={"https://bgm.tv/subject/" + item.id}
        target="_blank"
        rel="noopener noreferrer"
      >
        在 Bangumi 查看 <ExternalLink size={14} />
      </a>
    </article>
  );
}

function Retry({ error, reload }: { error: string; reload: () => void }) {
  return (
    <p className="warn-line" role="alert">
      {error}{" "}
      <button className="text-button" onClick={reload}>
        重试
      </button>
    </p>
  );
}

export function Discovery({ entries, initialId, collect, close, openEntry }: Props) {
  const today = shanghaiDay();
  const currentYear = Number(today.slice(0, 4));
  const [year, setYear] = useState(currentYear);
  const [quarter, setQuarter] = useState(Math.ceil(Number(today.slice(5, 7)) / 3));
  const [sort, setSort] = useState<DiscoverySort>("heat");
  const [genre, setGenre] = useState("");
  const [studio, setStudio] = useState("");
  const [limit, setLimit] = useState(20);
  const [selected, setSelected] = useState(initialId);
  const [saving, setSaving] = useState<number>();
  const [failed, setFailed] = useState<{ id: number; reason: string }>();
  const lastCard = useRef<HTMLButtonElement | null>(null);
  const back = useRef<HTMLButtonElement>(null);
  const { items, loading, error, cachedAt, reload } = useSeason(initialId ? 0 : year, quarter);
  const known = useMemo(() => new Map(entries.map((e) => [e.bangumi_id, e])), [entries]);
  const genres = useMemo(() => options(items, "genres"), [items]);
  const studios = useMemo(() => options(items, "studios"), [items]);
  const results = useMemo(
    () => selectSeason(items, sort, genre, studio),
    [items, sort, genre, studio],
  );

  useEffect(() => {
    if (selected) back.current?.focus();
    else lastCard.current?.focus();
  }, [selected]);

  function reset() {
    setGenre("");
    setStudio("");
    setLimit(20);
  }
  async function save(id: number, status: "planned" | "watching") {
    if (saving || known.has(id)) return;
    setSaving(id);
    setFailed(undefined);
    try {
      await collect(id, status);
    } catch (e) {
      setFailed({ id, reason: message(e) });
    } finally {
      setSaving(undefined);
    }
  }
  function actions(item: DiscoveryItem) {
    const e = known.get(item.id);
    return (
      <div className="discover-controls">
        {e ? (
          <button
            className="btn neutral"
            disabled={!!saving}
            onClick={() => openEntry(e)}
            aria-label={"已收藏 " + title(item) + "，查看分集"}
          >
            <Check size={15} /> 已收藏 · {watchLabels[e.watch_status]}
          </button>
        ) : saving === item.id ? (
          <span role="status">正在收藏…</span>
        ) : (
          <>
            <button
              className="btn neutral"
              aria-label={"想看 " + title(item)}
              disabled={!!saving}
              onClick={() => save(item.id, "planned")}
            >
              <Bookmark size={14} />
              想看
            </button>
            <button
              className="btn primary"
              aria-label={"在看 " + title(item)}
              disabled={!!saving}
              onClick={() => save(item.id, "watching")}
            >
              <Play size={14} />
              在看
            </button>
          </>
        )}
        {!e && failed?.id === item.id && <small role="alert">{failed.reason}</small>}
      </div>
    );
  }

  return (
    <Modal title={selected ? "番剧详情" : "新番探索"} wide busy={!!saving} onClose={close}>
      <div className="modal-body discover">
        {selected && (
          <div>
            {!initialId && (
              <button
                className="text-button discover-back"
                ref={back}
                disabled={!!saving}
                onClick={() => setSelected(undefined)}
              >
                <ArrowLeft size={16} />
                返回新番探索
              </button>
            )}
            <Detail key={selected} id={selected} actions={actions} />
          </div>
        )}
        {!initialId && (
          <div hidden={!!selected}>
            <fieldset className="discover-filters" disabled={!!saving}>
              <select
                aria-label="年份"
                value={year}
                onChange={(e) => {
                  setYear(Number(e.target.value));
                  reset();
                }}
              >
                {Array.from(
                  { length: currentYear - firstYear + 2 },
                  (_, i) => currentYear + 1 - i,
                ).map((n) => (
                  <option value={n} key={n}>
                    {n} 年
                  </option>
                ))}
              </select>
              <select
                aria-label="季度"
                value={quarter}
                onChange={(e) => {
                  setQuarter(Number(e.target.value));
                  reset();
                }}
              >
                {seasons.map((s, i) => (
                  <option value={i + 1} key={s}>
                    {s} {i * 3 + 1}–{i * 3 + 3}月
                  </option>
                ))}
              </select>
              <select
                aria-label="类型"
                value={genre}
                onChange={(e) => {
                  setGenre(e.target.value);
                  setLimit(20);
                }}
              >
                <option value="">全部类型</option>
                {genres.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
              <select
                aria-label="制作公司"
                value={studio}
                onChange={(e) => {
                  setStudio(e.target.value);
                  setLimit(20);
                }}
              >
                <option value="">全部制作公司</option>
                {studios.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
              <select
                aria-label="排序"
                value={sort}
                onChange={(e) => {
                  setSort(e.target.value as DiscoverySort);
                  setLimit(20);
                }}
              >
                {Object.entries(discoverySorts).map(([key, name]) => (
                  <option key={key} value={key}>
                    {name}
                  </option>
                ))}
              </select>
            </fieldset>
            <div className="discover-count">
              <p role="status">
                Bangumi · {results.length} 部
                {loading ? " · 正在加载本季…" : error ? " · 目录未加载完整" : ""}
              </p>
              {(studio || genre) && (
                <button className="text-button" onClick={reset}>
                  清空筛选
                </button>
              )}
            </div>
            {cachedAt !== undefined && (
              <p className="hint" role="status">
                Bangumi 暂时不稳定，部分结果来自 {new Date(cachedAt).toLocaleString("zh-CN")}{" "}
                的缓存。{" "}
                {!loading && !error && (
                  <button type="button" className="text-button" onClick={reload}>
                    刷新目录
                  </button>
                )}
              </p>
            )}
            {error && <Retry error={error} reload={reload} />}
            {!loading && !error && !results.length && (
              <p className="hint">
                {genre || studio
                  ? "没有符合筛选条件的番剧。"
                  : "本季暂无收录的动画，换个季度试试。"}
              </p>
            )}
            <ul className="discover-grid">
              {results.slice(0, limit).map((s) => (
                <li key={s.id}>
                  <button
                    className="discover-card"
                    aria-label={"查看详情 " + title(s)}
                    disabled={!!saving}
                    onClick={(e) => {
                      lastCard.current = e.currentTarget;
                      setSelected(s.id);
                    }}
                  >
                    <span className="discover-poster">
                      <Cover url={s.cover_url} name={title(s)} />
                      {s.score && (
                        <span>
                          <Star size={13} />
                          {s.score.toFixed(1)}
                        </span>
                      )}
                    </span>
                    <strong>{title(s)}</strong>
                    <small>
                      {s.date} · {s.platform || "动画"}
                    </small>
                    <small>{s.studios.join("、") || "制作公司待补"}</small>
                  </button>
                  {actions(s)}
                </li>
              ))}
            </ul>
            {results.length > limit && (
              <button className="btn neutral discover-more" onClick={() => setLimit(limit + 20)}>
                显示更多
              </button>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
