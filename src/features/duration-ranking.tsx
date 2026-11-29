"use client";

import { useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";
import { Modal } from "@/components/ui/dialog";
import type { DurationRow } from "@/lib/domain/duration";
import { Cover } from "./cover";

function elapsed(seconds: number) {
  const whole = Math.round(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const remainder = whole % 60;
  const parts = [];
  if (hours) parts.push(hours.toLocaleString("zh-CN") + " 小时");
  if (minutes) parts.push(minutes + " 分钟");
  if (remainder) parts.push(remainder + " 秒");
  return parts.join(" ") || "0 分钟";
}

export function DurationTotal({ rows, watched }: { rows: DurationRow[]; watched: number }) {
  const known = rows.reduce((sum, row) => sum + row.exactCount + row.estimatedCount, 0);
  const total = rows.reduce((sum, row) => sum + (row.totalSeconds ?? 0), 0);
  return (
    <>
      <strong>{known || !watched ? elapsed(total) : "暂无时长数据"}</strong>
      <small>{known < watched
        ? `已计入 ${known.toLocaleString("zh-CN")} / ${watched.toLocaleString("zh-CN")} 集`
        : "按已看分集的内容时长估算"}</small>
    </>
  );
}

const pageSize = 20;

function EpisodeDetails({ row, onClose }: { row: DurationRow; onClose: () => void }) {
  const [page, setPage] = useState(0);
  const lastPage = Math.ceil(row.watched / pageSize) - 1;
  const current = Math.min(page, lastPage);
  const first = current * pageSize + 1;
  const last = Math.min(row.watched, first + pageSize - 1);
  const byNumber = useMemo(() => new Map(row.episodes.map(ep => [ep.number, ep])), [row.episodes]);
  return (
    <Modal
      title={row.title + " · 分集明细"}
      description={`已看 ${row.watched.toLocaleString("zh-CN")} 集 · ${row.exactCount} 集有时长 · ${row.estimatedCount} 集按本番均值估算 · ${row.missingCount} 集缺少数据`}
      onClose={onClose}
    >
      <div className="modal-body">
        {row.missingCount > 0 && (
          <p className="duration-hint">已关联 Bangumi 的番剧可在片单的追番手记中点“刷新章节”，获取可用的分集时长。</p>
        )}
        <ul className="duration-episodes">
          {Array.from({ length: last - first + 1 }, (_, i) => {
            const number = first + i;
            const episode = byNumber.get(number);
            const seconds = episode?.seconds ?? row.averageSeconds;
            return (
              <li key={number}>
                <div>
                  <strong>第 {number} 集</strong>
                  {episode?.title && <span>{episode.title}</span>}
                </div>
                <div>
                  <strong>{seconds === null ? "暂无数据" : elapsed(seconds)}</strong>
                  {seconds !== null && <span>{episode?.seconds != null ? "分集时长" : "本番平均时长估算"}</span>}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
      {lastPage > 0 && (
        <div className="modal-foot duration-pages">
          <button type="button" className="btn neutral" disabled={!current} onClick={() => setPage(current - 1)}>上一页</button>
          <span aria-live="polite">第 {first}–{last} 集</span>
          <button type="button" className="btn neutral" disabled={current === lastPage} onClick={() => setPage(current + 1)}>下一页</button>
        </div>
      )}
    </Modal>
  );
}

export function DurationRanking({ rows }: { rows: DurationRow[] }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const detail = selected === null ? undefined : rows.find(row => row.id === selected);
  const maximum = rows[0]?.totalSeconds ?? 0;
  return (
    <section className="dash-panel duration-panel" aria-labelledby="duration-ranking-title">
      <h2 id="duration-ranking-title">番剧观看时长榜</h2>
      <p className="chart-note">按全量已看进度估算。优先使用分集时长，缺失时采用该番的平均时长。</p>
      {rows.length ? (
        <ol className="duration-list">
          {(expanded ? rows : rows.slice(0, 8)).map(row => (
            <li key={row.id}>
              <button type="button" className="duration-row"
                aria-label={`查看《${row.title}》的分集明细`}
                aria-describedby={`watched-${row.id} length-${row.id}`}
                aria-haspopup="dialog"
                onClick={() => setSelected(row.id)}>
                <span className="duration-cover" aria-hidden="true"><Cover url={row.cover_url} name={row.title} /></span>
                <span className="duration-name">{row.title}</span>
                <span className="duration-count" id={`watched-${row.id}`}>已看 {row.watched.toLocaleString("zh-CN")} 集</span>
                <span className="duration-value" id={`length-${row.id}`}>
                  {row.totalSeconds === null ? "暂无数据" : elapsed(row.totalSeconds)}
                  {row.totalSeconds !== null && row.missingCount > 0 && <small>部分数据</small>}
                </span>
                <span className="duration-bar" aria-hidden="true">
                  {row.totalSeconds !== null && maximum > 0 && <i style={{ width: 100 * row.totalSeconds / maximum + "%" }} />}
                </span>
                <ChevronRight className="duration-chevron" size={18} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ol>
      ) : <p className="dash-empty">有已看集数的番剧会出现在这里。</p>}
      {rows.length > 8 && (
        <button className="text-button duration-expand" type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "收起榜单" : `查看全部 ${rows.length} 部`}
        </button>
      )}
      {detail && <EpisodeDetails key={detail.id} row={detail} onClose={() => setSelected(null)} />}
    </section>
  );
}
