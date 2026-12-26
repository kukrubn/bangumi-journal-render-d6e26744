"use client";
import { useMemo, useState, type FormEvent } from "react";
import { CalendarPlus, CheckCircle2, ChevronLeft, ChevronRight, Play } from "lucide-react";
import { Modal } from "@/components/ui/dialog";
import { message, operationId, request, type Saved } from "@/lib/client";
import { useCloud } from "./cloud";
import { finished } from "@/lib/domain/shelf-sync";
import { AppError, shanghaiDay, title, watchLabels, type Entry } from "@/lib/domain/library";
import { playableUrl, timeLabel, type JournalIndex, type WatchEvent } from "@/lib/domain/journal";
import { numberedEpisodes, rankDurations } from "@/lib/domain/duration";
import { watchRange, type RecordingMode } from "@/lib/domain/history";
import { Cover } from "./cover";
import "./episodes.css";

export type Recording = {
  entry: Entry;
  mode: RecordingMode;
  day?: string;
  episode?: number;
  event?: WatchEvent;
};
type Actions = {
  record: (options: Recording) => void;
  write: (entry: Entry, episode: number, noteId?: string) => void;
};
const watchDate = (event: WatchEvent) => shanghaiDay(new Date(event.watched_at));
const limit = (e: Entry) => e.total_episodes ?? 2147483647;
const pageSize = 20;

export function EpisodeDetails({
  entry,
  index,
  today,
  record,
  write,
  close,
  edit,
  journal,
  discover,
  series,
  plus,
  busy,
}: Actions & {
  entry: Entry;
  index: JournalIndex;
  today: string;
  close: () => void;
  edit: () => void;
  journal: () => void;
  discover: () => void;
  series: () => void;
  plus: () => void;
  busy: boolean;
}) {
  const seen = entry.watched_episodes;
  const hasNext = seen < limit(entry);
  const [page, setPage] = useState(Math.floor(Math.max(0, seen - (hasNext ? 0 : 1)) / pageSize));
  const catalogue = useMemo(
    () => numberedEpisodes(entry, index.episodes[entry.id] ?? []),
    [entry, index],
  );
  const duration = useMemo(() => rankDurations([entry], index.episodes)[0], [entry, index]);
  const events = useMemo(() => {
    const grouped = new Map<number, WatchEvent[]>();
    for (const w of index.watch_events ?? []) {
      if (w.entry_id !== entry.id) continue;
      const group = grouped.get(w.episode_number) ?? [];
      group.push(w);
      grouped.set(w.episode_number, group);
    }
    return grouped;
  }, [entry.id, index]);
  const notes = index.notes[entry.id] ?? [];
  const link = index.links[entry.id]?.map((l) => playableUrl(l.url)).find(Boolean);
  let count = Math.max(seen, entry.total_episodes ?? (hasNext ? seen + 1 : seen));
  for (const n of events.keys()) count = Math.max(count, n);
  if (!entry.total_episodes) for (const n of catalogue.keys()) count = Math.max(count, n);
  const start = Math.min(page, Math.floor((count - 1) / pageSize)) * pageSize + 1;
  const end = Math.min(count, start + pageSize - 1);
  return (
    <Modal title={title(entry)} description="分集详情" wide onClose={close}>
      <div className="modal-body episode-sheet">
        <div className="episode-summary">
          <span className="mini-cover">
            <Cover url={entry.cover_url} name={title(entry)} />
          </span>
          <div>
            <strong>
              {watchLabels[entry.watch_status]} · 已看 {seen} / {entry.total_episodes ?? "?"} 集
            </strong>
            {entry.total_episodes && (
              <progress aria-label="分集进度" value={seen} max={entry.total_episodes} />
            )}
            <p>
              {duration?.totalSeconds
                ? (duration.missingCount ? "已知时长 " : "累计观看 ") +
                  (duration.estimatedCount ? "约 " : "") +
                  timeLabel(duration.totalSeconds)
                : "暂无观看时长"}
            </p>
            <button className="text-button" onClick={edit}>
              编辑资料
            </button>
            {" · "}
            <button className="text-button" onClick={journal}>
              手记与播放链接
            </button>
          </div>
        </div>
        <div className="episode-actions">
          {entry.bangumi_id && (
            <button className="btn neutral" onClick={discover}>番剧资料</button>
          )}
          <button className="btn neutral" onClick={series}>
            {entry.bangumi_id && (!hasNext || entry.watch_status === "completed") ? "查看续作" : "系列与观看顺序"}
          </button>
          {link && (
            <a className="btn primary" href={link} target="_blank" rel="noopener noreferrer">
              <Play size={14} />
              {hasNext ? "继续观看第 " + (seen + 1) + " 集" : "打开播放链接"}
            </a>
          )}
          {hasNext && (
            <button className="btn primary" disabled={busy} onClick={plus}>
              +1
            </button>
          )}
          {hasNext && (
            <button
              className="btn neutral"
              disabled={busy}
              onClick={() => record({ entry, mode: "advance" })}
            >
              批量标记
            </button>
          )}
          {seen > 0 && (
            <button
              className="btn neutral"
              disabled={busy}
              onClick={() => record({ entry, mode: "history" })}
            >
              历史补录
            </button>
          )}
        </div>
        <div className="episode-head">
          <strong>
            分集记录 · {start}–{end}
          </strong>
          {count > pageSize && (
            <div>
              <button
                className="icon-btn"
                aria-label="上一组分集"
                disabled={start === 1}
                onClick={() => setPage((start - 1) / pageSize - 1)}
              >
                <ChevronLeft />
              </button>
              <button
                className="icon-btn"
                aria-label="下一组分集"
                disabled={end === count}
                onClick={() => setPage(page + 1)}
              >
                <ChevronRight />
              </button>
            </div>
          )}
        </div>
        <ol>
          {Array.from({ length: end - start + 1 }, (_, i) => {
            const n = i + start,
              episode = catalogue.get(n),
              watched = events.get(n) ?? [];
            const seconds = episode?.duration_seconds ?? entry.average_duration_seconds;
            const air = episode?.air_date;
            return (
              <li key={n}>
                <div className="episode-head">
                  <strong>
                    {n <= seen && <CheckCircle2 size={15} />} 第 {n} 集 {episode?.title}
                  </strong>
                  <button className="text-button" onClick={() => write(entry, n)}>
                    写短评
                  </button>
                </div>
                <p>
                  {n <= seen ? "已看" : "未看"} ·{" "}
                  {seconds ? (episode?.duration_seconds ? "" : "约 ") + timeLabel(seconds) : "片长未知"}{" "}
                  ·{" "}
                  {air === today
                    ? "今日更新"
                    : air
                      ? air + (air > today ? " 待放送" : " 放送")
                      : "放送日未知"}
                </p>
                {watched.map((w) => (
                  <button
                    key={w.id}
                    className="episode-date"
                    disabled={busy}
                    onClick={() => record({ entry, mode: "correct", event: w })}
                  >
                    {watchDate(w)} 看完 · 修改日期
                  </button>
                ))}
                {!watched.length && n <= seen && (
                  <button
                    className="episode-date"
                    disabled={busy}
                    onClick={() => record({ entry, mode: "history", episode: n })}
                  >
                    补充观看日期
                  </button>
                )}
                {n > seen && n <= limit(entry) && (
                  <button
                    className="episode-date"
                    disabled={busy}
                    onClick={() => record({ entry, mode: "advance", episode: n })}
                  >
                    标记看到第 {n} 集
                  </button>
                )}
                {notes
                  .filter((note) => note.episode_number === n)
                  .map((note) => (
                    <button
                      key={note.id}
                      className="episode-note"
                      onClick={() => write(entry, n, note.id)}
                    >
                      {note.position_seconds != null && <b>🔖 {timeLabel(note.position_seconds)} </b>}
                      {note.body || "分集书签"}
                    </button>
                  ))}
              </li>
            );
          })}
        </ol>
      </div>
    </Modal>
  );
}

export function RecordDialog({
  options,
  today,
  close,
  saved,
  conflict,
}: {
  options: Recording;
  today: string;
  close: () => void;
  saved: (result: Saved, feedback: string) => void;
  conflict: () => void;
}) {
  const { entry, event, episode } = options;
  const cloud = useCloud();
  const [mode, setMode] = useState(options.mode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const old = mode === "history",
    correct = mode === "correct";
  const fillFrom = options.mode === "history" ? (episode ?? 1) : 1;
  const first = event?.episode_number ?? (old ? fillFrom : entry.watched_episodes + 1);
  const max = old ? entry.watched_episodes : Math.min(first + 499, limit(entry));
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const data = new FormData(e.currentTarget);
    setBusy(true);
    try {
      if (event?.id.startsWith("local:")) throw new AppError(422, "请在这条记录同步后再修改日期");
      const payload = watchRange({
        day: data.get("day"),
        mode,
        version: entry.version,
        eventId: event?.id,
        first: old ? data.get("first") : first,
        last: correct ? first : data.get("last"),
      });
      const prediction = cloud
        ? await cloud.engine.enqueue({
            kind: "history",
            entryId: entry.id,
            id: operationId(),
            at: new Date().toISOString(),
            ...payload,
            mode,
          })
        : null;
      const result = prediction
        ? {
            entry: prediction.entry,
            affected: prediction.affected,
            advanced: mode === "advance",
            suggestCompletion: mode === "advance" && finished(prediction.entry),
          }
        : await request<Saved & { affected: number }>(
            "/api/library/" + entry.id + "/history",
            "POST",
            payload,
          );
      saved(
        result,
        !result.affected
          ? "没有新增记录，已有日期已保留"
          : correct
            ? "已修改观看日期"
            : old
              ? "已补录 " + result.affected + " 集，进度未变"
              : "已记录到第 " + payload.last + " 集",
      );
    } catch (e) {
      if (e instanceof AppError && e.status === 409) conflict();
      else setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      onClose={close}
      busy={busy}
      title={correct ? "修改第 " + first + " 集的观看日期" : "记录观看"}
      description={title(entry) + " · 已看 " + entry.watched_episodes + " 集"}
    >
      <form onSubmit={submit}>
        <div className="modal-body fields episode-record">
          {!correct && (
            <div className="tabs">
              <button
                type="button"
                aria-pressed={!old}
                disabled={entry.watched_episodes >= limit(entry)}
                onClick={() => {
                  setMode("advance");
                  setError("");
                }}
              >
                推进进度
              </button>
              <button
                type="button"
                aria-pressed={old}
                disabled={!entry.watched_episodes}
                onClick={() => {
                  setMode("history");
                  setError("");
                }}
              >
                只补日期
              </button>
            </div>
          )}
          <label>
            观看日期（上海时间）
            <input
              type="date"
              required
              name="day"
              min="1900-01-01"
              max={today}
              defaultValue={event ? watchDate(event) : (options.day ?? today)}
            />
          </label>
          {!correct && (
            <div className="form-pair" key={mode}>
              <label>
                从第几集
                <input
                  type="number"
                  name="first"
                  min="1"
                  max={max}
                  required
                  readOnly={!old}
                  defaultValue={first}
                />
              </label>
              <label>
                到第几集
                <input
                  type="number"
                  name="last"
                  min={old ? 1 : first}
                  max={max}
                  required
                  defaultValue={mode === options.mode && episode ? episode : first}
                />
              </label>
            </div>
          )}
          <p>
            {correct
              ? "仅移动这一条月历记录，已看集数不变。"
              : old
                ? "只为已看集数补充日期，跳过已记录的集数。已看进度和累计时长保持不变。"
                : "从下一集连续记录到所选集数，并更新片单进度。"}
            {!correct && " 每次最多 500 集。"}
          </p>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
        </div>
        <footer className="modal-foot">
          <button type="button" className="btn neutral ml-auto" disabled={busy} onClick={close}>
            取消
          </button>
          <button type="submit" disabled={busy} className="btn primary">
            <CalendarPlus size={16} />
            {busy ? "保存中…" : correct ? "保存日期" : old ? "确认补录" : "确认标记"}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
