"use client";
import { createContext, useContext, useState, useSyncExternalStore, type MouseEvent } from "react";
import type { ShelfEngine } from "@/lib/offline/engine";
import { actionGroup, type Action, type Pending } from "@/lib/domain/shelf-sync";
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

function kindLabel(a: Action) {
  if (a.kind === "reading")
    return a.noteChange ? "阅读笔记" : !a.expected ? "书目导入" : a.book ? "阅读记录" : "移除作品";
  return {
    progress: "追番进度",
    history: "观看历史",
    undo: "撤销进度",
    complete: "完结评分",
    note: "番剧笔记",
  }[a.kind];
}

export function SyncNotice() {
  const cloud = useCloud();
  const state = useCloudState();
  const [error, setError] = useState("");
  const [retrying, setRetrying] = useState(false);
  const [selected, select] = useState("");
  if (!cloud || !state?.data) return null;
  const failures = new Map<string, Pending[]>();
  for (const item of state.pending) {
    if (!item.failure) continue;
    const key = actionGroup(item.action);
    const items = failures.get(key);
    if (items) items.push(item);
    else failures.set(key, [item]);
  }
  const group = failures.get(selected) ?? failures.values().next().value;
  const failed = group?.[0];
  const count = state.pending.length;
  if (failed && group) {
    const shelf = state.data.shelf;
    const label = (item: Action) => {
      if (item.kind === "reading")
        return (
          item.book?.title ??
          shelf.organizer?.books?.find((b) => b.id === item.entryId)?.title ??
          "已移除的书籍"
        );
      const anime = shelf.entries.find((e) => e.id === item.entryId);
      return anime ? title(anime) : "已移除的番剧";
    };
    const waiting = state.pending.filter((item) => !item.failure).length;
    const { action: a } = failed;
    const entry = state.data.shelf.entries.find((e) => e.id === a.entryId);
    const reading = a.kind === "reading";
    const notes = a.kind === "note";
    const last = group[group.length - 1].action;
    const recover =
      reading && a.expected === null && !!a.book && failed.failure?.includes("数据库约束");
    const retry = async () => {
      setError("");
      setRetrying(true);
      try {
        await cloud.engine.retryFailed(a.id);
      } catch (e) {
        setError(message(e));
      } finally {
        setRetrying(false);
      }
    };
    const dismiss = async () => {
      if (
        !confirm(
          "将放弃《" +
            label(a) +
            "》的 " +
            group.length +
            " 项本机修改，保留云端记录。确定继续吗？",
        )
      )
        return;
      try {
        setError("");
        await cloud.engine.discard(a);
      } catch (e) {
        setError(message(e));
      }
    };
    return (
      <section className="sync-notice conflict" role="alert">
        <div className="sync-failures">
          <label>
            同步管理 · {failures.size} 组待处理{waiting ? " · 另有 " + waiting + " 项等待上传" : ""}
            <select
              aria-label="未同步记录"
              value={actionGroup(a)}
              disabled={retrying}
              onChange={(event) => {
                select(event.target.value);
                setError("");
              }}
            >
              {Array.from(failures, ([key, items]) => {
                const item = items[0].action;
                return (
                  <option key={key} value={key}>
                    {kindLabel(item)} · {label(item)} · {items.length} 项 ·{" "}
                    {new Date(item.at).toLocaleString("zh-CN")}
                  </option>
                );
              })}
            </select>
          </label>
          <strong>
            《{label(a)}》有 {group.length} 项修改未同步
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
          {state.offline ? (
            <p>当前离线，联网后可逐组重试。</p>
          ) : (
            state.error && <p>{state.error}</p>
          )}
          <div key={a.id}>
            {last.kind === "reading" && last.book && !last.noteChange && (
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
            {(last.kind === "reading"
              ? last.noteChange || !last.book
              : last.kind !== "note" || !last.body) && (
              <details>
                <summary>查看本机修改，放弃前可复制</summary>
                <textarea
                  aria-label="未同步的修改"
                  readOnly
                  value={JSON.stringify(
                    group.map(({ action }) =>
                      action.kind === "reading" && action.noteChange ? action.noteChange : action,
                    ),
                    null,
                    2,
                  )}
                  onFocus={(e) => e.target.select()}
                />
              </details>
            )}
          </div>
          {error && <p>{error}</p>}
        </div>
        <button
          type="button"
          className="btn primary"
          disabled={state.busy || state.offline || retrying}
          onClick={retry}
        >
          {retrying ? "核对中…" : recover ? "重试导入" : "重试此组"}
        </button>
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
