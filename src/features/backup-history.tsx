"use client";
import { useEffect, useState } from "react";
import { Clock3, Download, History as HistoryIcon, ScanEye, Trash2 } from "lucide-react";
import {
  dueAt,
  historyLimit,
  intervals,
  type History,
  type Interval,
} from "@/lib/domain/backup-history";
import {
  captureBackup,
  configureBackups,
  onHistoryChange,
  readHistory,
  removeVersion,
  versionFile,
  type BackupOwner,
} from "@/lib/offline/backup-history";
import { message } from "@/lib/client";
import "./backup-history.css";

const time = (at: number) => new Date(at).toLocaleString("zh-CN", { hour12: false });
const filename = (at: number) =>
  "bangumi-journal-snapshot-" +
  new Date(at).toISOString().slice(0, 19).replaceAll(":", "-") +
  "Z.json";

type Props = {
  owner: BackupOwner;
  busy: boolean;
  run: (task: () => Promise<void>) => Promise<void>;
  download: (file: Blob, name: string, format: "json") => Promise<void>;
  preview: (file: Blob, name: string, id: string) => Promise<void>;
  removed: (id: string) => void;
};

export function BackupHistory({ owner, busy, run, download, preview, removed }: Props) {
  const [history, setHistory] = useState<History>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [removing, setRemoving] = useState("");
  useEffect(() => {
    let change = 0;
    const read = () => {
      const request = ++change;
      void readHistory(owner).then(
        (next) => {
          if (request === change) {
            setError("");
            setHistory(next);
          }
        },
        (e) => {
          if (request === change) {
            setHistory(undefined);
            setError(message(e));
          }
        },
      );
    };
    const stop = onHistoryChange(read);
    read();
    return () => {
      change++;
      stop();
    };
  }, [owner, retry]);
  const next = history && dueAt(history);
  const latest = history?.versions[0];
  return (
    <section className="snapshot-panel" aria-labelledby="snapshot-title">
      <h3 id="snapshot-title">
        <HistoryIcon size={19} />
        本机快照
      </h3>
      <p>
        定期备份默认关闭。开启后立即备份，之后在应用打开或回到前台时检查到期时间。应用关闭期间暂停，错过的备份会在下次打开时补一份。
      </p>
      <p>
        {owner.guest
          ? "只备份本机片单，切换到云端账号后快照仍保留在这里。"
          : "仅在云端账号完成同步后备份。退出登录或会话失效后会清理此账号的快照，请提前下载需要保留的 JSON。"}
      </p>
      <p className="hint">
        本设备最多保留最近 {historyLimit}{" "}
        份，含私人笔记。清除网站数据或卸载会丢失快照，请勿在公共设备上开启。
      </p>
      {error && (
        <p role="alert" className="error">
          {error}{" "}
          <button type="button" className="text-button" onClick={() => setRetry((n) => n + 1)}>
            重新读取
          </button>
        </p>
      )}
      {history && (
        <>
          <div className="snapshot-actions">
            <label>
              定期备份
              <select
                value={history.interval}
                disabled={busy}
                onChange={(e) => {
                  const interval = e.currentTarget.value as Interval;
                  void run(() => configureBackups(owner, interval));
                }}
              >
                {Object.entries(intervals).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              disabled={busy}
              className="btn neutral"
              onClick={() => void run(() => captureBackup(owner, true))}
            >
              <Clock3 size={16} />
              立即备份
            </button>
          </div>
          <div className="snapshot-status" role="status">
            <p>{latest ? "最近备份 " + time(latest.saved) : "还没有本机快照"}</p>
            {next != null && (
              <p>{next > Date.now() ? "下次到期 " + time(next) : "已到期，等待备份"}</p>
            )}
          </div>
          {history.failure && (
            <p role="alert" className="error">
              {time(history.failure.at)} 备份失败。{history.failure.reason}
            </p>
          )}
          {!!latest && (
            <ol aria-label="本机快照历史">
              {history.versions.map(({ id, saved, manual, anime, books, file }) => (
                <li key={id}>
                  <div>
                    <strong>{time(saved)}</strong>
                    <small>
                      {manual ? "手动" : "定期"} · {anime} 部番剧 · {books} 本书 ·{" "}
                      {Math.ceil(file.size / 1024)} KiB
                    </small>
                  </div>
                  <div className="snapshot-buttons">
                    {removing === id ? (
                      <>
                        <span>只删除这份快照？</span>
                        <button
                          type="button"
                          className="btn small neutral"
                          disabled={busy}
                          onClick={() => setRemoving("")}
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          className="btn small danger"
                          disabled={busy}
                          onClick={() =>
                            void run(async () => {
                              await removeVersion(owner, id);
                              removed(id);
                              setRemoving("");
                            })
                          }
                        >
                          确认删除快照
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="btn small neutral"
                          disabled={busy}
                          onClick={() =>
                            void run(async () => {
                              const version = await versionFile(owner, id);
                              await download(version.file, filename(saved), "json");
                            })
                          }
                        >
                          <Download size={14} />
                          下载
                        </button>
                        <button
                          type="button"
                          className="btn small neutral"
                          disabled={busy}
                          onClick={() =>
                            void run(async () => {
                              const version = await versionFile(owner, id);
                              await preview(version.file, filename(saved), id);
                            })
                          }
                        >
                          <ScanEye size={14} />
                          预览恢复
                        </button>
                        <button
                          type="button"
                          className="btn small danger-ghost"
                          disabled={busy}
                          onClick={() => setRemoving(id)}
                        >
                          <Trash2 size={14} />
                          删除
                        </button>
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </section>
  );
}
