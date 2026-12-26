import { useEffect, useMemo, useState } from "react";
import { Bell, BellOff, CheckCheck, ChevronRight, Moon } from "lucide-react";
import { Modal } from "@/components/ui/dialog";
import { message } from "@/lib/client";
import { title, type Entry } from "@/lib/domain/library";
import type { JournalIndex } from "@/lib/domain/journal";
import {
  inQuietHours,
  markRead,
  parseReminders,
  reminders,
  type Reminder,
  type ReminderPreferences,
} from "@/lib/domain/notifications";
import type { Pick } from "@/lib/domain/today";
import "./notifications.css";

type Props = {
  board: Pick[];
  entries: Entry[];
  index: JournalIndex;
  today: string;
  openEntry: (e: Entry) => void;
  value: ReminderPreferences;
  save: (next: ReminderPreferences) => Promise<void>;
  disabled: boolean;
};
type Tab = "all" | "unread" | "settings";

function ReminderSettings({
  entries,
  value,
  commit,
  disabled,
}: {
  entries: Entry[];
  value: ReminderPreferences;
  commit: Props["save"];
  disabled: boolean;
}) {
  const [quiet, setQuiet] = useState(!!value.quiet);
  const [start, setStart] = useState(value.quiet?.start ?? "22:00");
  const [end, setEnd] = useState(value.quiet?.end ?? "08:00");
  const [threshold, setThreshold] = useState(String(value.threshold));
  const [muted, setMuted] = useState(() => new Set(value.muted));
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(20);
  const matches = useMemo(() => {
    const keyword = q.trim().toLowerCase();
    const alreadyMuted = new Set(value.muted);
    return entries
      .filter((e) => [e.title_cn, e.title_original].some((t) => t?.toLowerCase().includes(keyword)))
      .sort((a, b) => Number(alreadyMuted.has(b.id)) - Number(alreadyMuted.has(a.id)));
  }, [entries, q, value.muted]);
  return (
    <form
      className="reminder-settings"
      onSubmit={(event) => {
        event.preventDefault();
        void commit({
          ...value,
          threshold: Number(threshold),
          muted: [...muted],
          quiet: quiet ? { start, end } : null,
        });
      }}
    >
      <label className="reminder-tick">
        <input
          type="checkbox"
          checked={quiet}
          onChange={(e) => setQuiet(e.target.checked)}
          disabled={disabled}
        />
        免打扰
      </label>
      {quiet && (
        <div className="reminder-hours">
          <label>
            开始时间
            <input
              type="time"
              value={start}
              required
              disabled={disabled}
              onChange={(e) => setStart(e.target.value)}
            />
          </label>
          <label>
            结束时间
            <input
              type="time"
              value={end}
              required
              disabled={disabled}
              onChange={(e) => setEnd(e.target.value)}
            />
          </label>
        </div>
      )}
      <p>按北京时间隐藏未读角标，仍可在通知中心查看消息。</p>
      <label className="reminder-threshold">
        在看的番攒到
        <input
          type="number"
          aria-label="攒番提醒集数"
          min="1"
          max="100"
          inputMode="numeric"
          value={threshold}
          required
          disabled={disabled}
          onChange={(e) => setThreshold(e.target.value)}
        />
        集时提醒
      </label>
      <label>
        单番静音（已选 {muted.size} 部）
        <input
          type="search"
          placeholder="搜索番名"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setLimit(20);
          }}
        />
      </label>
      {matches.length === 0 && <p>暂无匹配的番剧</p>}
      <div className="reminder-mutes">
        {matches.slice(0, limit).map((entry) => (
          <label key={entry.id} className="reminder-tick">
            <input
              type="checkbox"
              checked={muted.has(entry.id)}
              disabled={disabled}
              onChange={(e) => {
                const next = new Set(muted);
                if (e.target.checked) next.add(entry.id);
                else next.delete(entry.id);
                setMuted(next);
              }}
            />
            {title(entry)}
          </label>
        ))}
        {matches.length > limit && (
          <button type="button" className="btn neutral" onClick={() => setLimit(limit + 30)}>
            显示更多
          </button>
        )}
      </div>
      <button type="submit" disabled={disabled} className="btn primary">
        保存提醒设置
      </button>
    </form>
  );
}

export function Notifications({
  entries,
  board,
  index,
  today,
  openEntry,
  value,
  save,
  disabled,
}: Props) {
  const [tab, setTab] = useState<Tab | null>(null);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [limit, setLimit] = useState(16);
  const [time, setTime] = useState(() => new Date());
  const quiet = inQuietHours(value.quiet, time);
  useEffect(() => {
    if (!value.quiet) return;
    const tick = () => setTime(new Date());
    tick();
    const timer = window.setInterval(tick, 15000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [value.quiet]);
  const inbox = useMemo(() => reminders(board, index, today, value), [board, index, today, value]);
  const unread = inbox.filter((r) => !r.read);
  const rows = tab === "unread" ? unread : inbox;
  const locked = saving || disabled;
  const switchTo = (next: Tab | null) => {
    setTab(next);
    setFeedback("");
    setLimit(16);
  };
  async function commit(next: () => ReminderPreferences) {
    if (locked) return false;
    setSaving(true);
    setFeedback("");
    try {
      await save(parseReminders(next()));
      return true;
    } catch (error) {
      setFeedback(message(error));
      return false;
    } finally {
      setSaving(false);
    }
  }
  async function inspect(r: Reminder) {
    if (saving) return;
    if (!r.read && !disabled && !(await commit(() => markRead(value, [r.id])))) return;
    switchTo(null);
    openEntry(r.entry);
  }
  return (
    <>
      <button
        type="button"
        className="reminder-trigger"
        aria-haspopup="dialog"
        aria-label={
          "通知中心" +
          (quiet ? "，免打扰中" : unread.length ? "，" + unread.length + " 条未读" : "")
        }
        onClick={() => switchTo("all")}
      >
        {quiet ? <Moon size={17} /> : <Bell size={17} />}通知
        {!quiet && unread.length > 0 && <span>{unread.length > 99 ? "99+" : unread.length}</span>}
      </button>
      {tab && (
        <Modal
          title="通知中心"
          onClose={() => switchTo(null)}
          wide
          busy={saving}
          description="近 7 天的放送动态和当前待追提醒，仅在应用内显示。"
        >
          <div className="modal-body reminders">
            <div className="reminder-toolbar">
              <button
                type="button"
                aria-pressed={tab === "all"}
                disabled={saving}
                onClick={() => switchTo("all")}
              >
                全部
              </button>
              <button
                type="button"
                aria-pressed={tab === "unread"}
                disabled={saving}
                onClick={() => switchTo("unread")}
              >
                未读 {unread.length}
              </button>
              <button
                type="button"
                aria-pressed={tab === "settings"}
                disabled={saving}
                onClick={() => switchTo("settings")}
              >
                提醒设置
              </button>
              {tab !== "settings" && unread.length > 0 && (
                <button
                  type="button"
                  disabled={locked}
                  onClick={() =>
                    void commit(() =>
                      markRead(
                        value,
                        inbox.map((r) => r.id),
                      ),
                    )
                  }
                >
                  <CheckCheck size={16} />
                  全部已读
                </button>
              )}
            </div>
            {quiet && <p className="reminder-hint">免打扰中，已隐藏未读角标。</p>}
            {disabled && <p className="reminder-hint">当前仅可查看，完成同步后可修改提醒。</p>}
            {feedback && (
              <p className="error" role="alert">
                {feedback}
              </p>
            )}
            {tab === "settings" ? (
              <ReminderSettings
                entries={entries}
                value={value}
                disabled={locked}
                key={JSON.stringify([value.muted, value.threshold, value.quiet])}
                commit={async (next) => {
                  if (await commit(() => next)) switchTo("all");
                }}
              />
            ) : (
              <>
                {!rows.length && (
                  <p className="reminder-none">{tab === "all" ? "暂无提醒" : "没有未读提醒"}</p>
                )}
                <ul>
                  {rows.slice(0, limit).map((r) => (
                    <li key={r.id} className="reminder-row">
                      <button type="button" disabled={saving} onClick={() => void inspect(r)}>
                        <span className={r.read ? "seen" : ""}>{r.label}</span>
                        <span>
                          <strong>{title(r.entry)}</strong>
                          <small>{r.text}</small>
                        </span>
                        <ChevronRight size={16} />
                      </button>
                      <div className="reminder-actions">
                        <button
                          type="button"
                          disabled={locked}
                          onClick={() =>
                            void commit(() =>
                              r.read
                                ? { ...value, read: value.read.filter((id) => id !== r.id) }
                                : markRead(value, [r.id]),
                            )
                          }
                        >
                          {r.read ? "标为未读" : "标为已读"}
                        </button>
                        <button
                          type="button"
                          disabled={locked}
                          onClick={() =>
                            void commit(() => ({
                              ...value,
                              muted: [...value.muted, r.entry.id],
                            }))
                          }
                        >
                          <BellOff size={15} />
                          静音此番
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
                {rows.length > limit && (
                  <button
                    type="button"
                    className="btn neutral"
                    onClick={() => setLimit(limit + 24)}
                  >
                    更多提醒
                  </button>
                )}
              </>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
