"use client";
import { createContext, useContext, useState, useSyncExternalStore, type MouseEvent } from "react";
import type { ShelfEngine } from "@/lib/offline/engine";
import { actionGroup } from "@/lib/domain/shelf-sync";
import { message } from "@/lib/client";
import { title } from "@/lib/domain/library";

export type View = "library" | "calendar" | "dashboard" | "settings";
export const CloudContext = createContext<{ engine: ShelfEngine; go: (view: View) => void } | null>(
  null,
);
export const useCloud = () => useContext(CloudContext);
const nothing = () => undefined;
const idle = () => nothing;
export function useCloudState() {
  const cloud = useCloud();
  return useSyncExternalStore(
    cloud?.engine.subscribe ?? idle,
    cloud?.engine.get ?? nothing,
    nothing,
  );
}
export function useNav() {
  const cloud = useCloud();
  return (event: MouseEvent<HTMLAnchorElement>, view: View, again?: () => void) => {
    if (
      !cloud ||
      event.defaultPrevented ||
      event.button !== 0 ||
      event.altKey ||
      event.shiftKey ||
      event.metaKey ||
      event.ctrlKey
    )
      return;
    event.preventDefault();
    if (again) again();
    else cloud.go(view);
  };
}

export function SyncNotice() {
  const cloud = useCloud();
  const state = useCloudState();
  const [error, setError] = useState("");
  const [retrying, setRetrying] = useState(false);
  if (!cloud || !state?.data) return null;
  const failed = state.pending.find((p) => p.failure);
  const count = state.pending.length;
  if (failed) {
    const { action: a } = failed;
    const entry = state.data.shelf.entries.find((e) => e.id === a.entryId);
    const reading = a.kind === "reading";
    const notes = a.kind === "note";
    const group = state.pending.filter(
      (p) => p.failure && actionGroup(p.action) === actionGroup(a),
    );
    const last = group[group.length - 1].action;
    const recover =
      reading && a.expected === null && !!a.book && failed.failure?.includes("数据库约束");
    const retry = async () => {
      setError("");
      setRetrying(true);
      try {
        await cloud.engine.retryImport(a.id);
      } catch (e) {
        setError(message(e));
      } finally {
        setRetrying(false);
      }
    };
    const dismiss = async () => {
      if (!confirm("将放弃这 " + group.length + " 项本机修改，保留云端记录。确定继续吗？")) return;
      try {
        setError("");
        await cloud.engine.discard(a);
      } catch (e) {
        setError(message(e));
      }
    };
    return (
      <section className="sync-notice conflict" role="alert">
        <div>
          <strong>
            {reading
              ? a.book
                ? "《" + a.book.title + "》"
                : "书架"
              : entry
                ? "《" + title(entry) + "》"
                : "这部番剧"}
            有 {group.length} 项修改未同步
          </strong>
          <p>
            {recover ? "上次导入未成功。联网后可以用本机保存的书目重新提交" : failed.failure}。
            {state.busy
              ? "正在核对云端记录。"
              : entry && !reading && !notes
                ? "上次同步时已看 " + entry.watched_episodes + " 集。"
                : ""}
            本机修改已暂停，未覆盖云端。
          </p>
          {last.kind === "reading" && last.book && (
            <details>
              <summary>查看本机阅读记录，放弃前可复制</summary>
              <textarea
                aria-label="本机阅读记录"
                readOnly
                value={JSON.stringify(last.book, null, 2)}
                onFocus={(e) => e.target.select()}
              />
            </details>
          )}
          {last.kind === "note" && last.body && (
            <details>
              <summary>查看本机笔记，放弃前可复制</summary>
              <textarea
                aria-label="未同步的笔记"
                readOnly
                value={last.body}
                onFocus={(e) => e.target.select()}
              />
            </details>
          )}
          {error && <p>{error}</p>}
        </div>
        {recover && (
          <button
            type="button"
            className="btn primary"
            disabled={state.busy || state.offline || retrying}
            onClick={retry}
          >
            {retrying ? "正在核对书架" : "重试导入"}
          </button>
        )}
        <button
          type="button"
          className="btn neutral"
          disabled={state.busy || retrying}
          onClick={dismiss}
        >
          {recover ? "放弃本机导入" : "保留云端记录"}
        </button>
      </section>
    );
  }
  if (!state.error && !state.offline && !state.volatile) return null;
  return (
    <div className="sync-notice" role="status">
      <span>
        {state.offline
          ? state.volatile
            ? "离线缓存不可用，请联网后再修改"
            : "当前离线"
          : state.error || "浏览器无法保存离线缓存，修改需联网确认"}
        {count
          ? " · " + count + " 项已存本机，联网后自动重试"
          : state.offline && !state.volatile
            ? " · 可以记录进度和笔记"
            : ""}
      </span>
      {!state.offline && state.error && (
        <button
          className="text-button"
          disabled={state.busy}
          onClick={() => cloud.engine.refresh()}
        >
          重新同步
        </button>
      )}
    </div>
  );
}
