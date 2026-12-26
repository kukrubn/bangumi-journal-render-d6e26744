"use client";
import { SyncNotice, useCloud, useCloudState, useNav } from "@/features/cloud";
import { Archive, CalendarDays, ChartColumn, Settings, LogOut } from "lucide-react";
import { useId, useRef, useState, type ReactNode } from "react";
import { Brand } from "./brand";
import { ThemeToggle } from "./theme-toggle";
import { request, message } from "@/lib/client";
import { Identity } from "@/features/account-panel";
import { leaveGuest } from "@/lib/guest-mode";
import { Modal } from "./ui/dialog";

const pages = [
  { view: "library", name: "兴趣空间", short: "首页", icon: Archive },
  { view: "calendar", name: "追番日历", short: "日历", icon: CalendarDays },
  { view: "dashboard", name: "统计看板", short: "看板", icon: ChartColumn },
  { view: "settings", name: "设置与数据", short: "设置", icon: Settings },
] as const;
type View = (typeof pages)[number]["view"];
export function WorkspaceNav({
  view,
  mobile = false,
  guest = false,
  onCurrent,
}: {
  view: View;
  mobile?: boolean;
  guest?: boolean;
  onCurrent?: () => void;
}) {
  const navigate = useNav();
  return (
    <nav className={mobile ? "bottom-nav" : "view-nav"} aria-label={mobile ? "快捷操作" : "应用导航"}>
      {pages.map(({ view: key, name, short, icon: Icon }) => {
        const current = view === key;
        const content = (
          <>
            <Icon size={mobile ? 19 : 17} />
            {mobile ? short : name}
          </>
        );
        if (guest)
          return (
            <a
              key={key}
              href={key === "library" ? "/guest" : "/guest/" + key}
              aria-current={current ? "page" : undefined}
              onClick={
                current && onCurrent
                  ? (e) => {
                      e.preventDefault();
                      onCurrent();
                    }
                  : undefined
              }
            >
              {content}
            </a>
          );
        return (
          <a
            key={key}
            href={"/" + key}
            aria-current={current ? "page" : undefined}
            onClick={(event) => navigate(event, key, current ? onCurrent : undefined)}
          >
            {content}
          </a>
        );
      })}
    </nav>
  );
}
export function ExitButton({
  guest,
  expanded = false,
  onConfirm,
}: {
  guest: boolean;
  expanded?: boolean;
  onConfirm: () => void | Promise<void>;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const cancelId = useId();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useCloudState()?.pending.length ?? 0;
  const label = guest ? "切换到云端账号" : "退出登录";
  function close() {
    setOpen(false);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }
  async function confirm() {
    if (busy) return;
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      setBusy(false);
      close();
    }
  }
  return (
    <>
      <button
        type="button"
        ref={trigger}
        className={expanded ? "btn neutral guest-switch" : "icon-btn"}
        disabled={busy}
        onClick={() => setOpen(true)}
        title={label}
        aria-label={label}
        aria-haspopup="dialog"
      >
        {expanded ? label : <LogOut size={18} />}
      </button>
      {open && (
        <Modal
          title={label + "？"}
          description={
            guest
              ? "本机片单会保留在这台设备上，不会自动同步到云端。"
              : pending
                ? "还有 " + pending + " 项修改未同步。建议同步完成后再退出，以免丢失这些修改。"
                : "已同步的记录会保留在云端。下次使用此账号时需要重新登录。"
          }
          initialFocusId={cancelId}
          onClose={close}
          busy={busy}
        >
          <footer className="modal-body flex flex-wrap justify-end gap-3">
            <button id={cancelId} className="btn neutral" type="button" onClick={close} disabled={busy}>
              取消
            </button>
            <button
              className={guest ? "btn primary" : "btn danger"}
              type="button"
              onClick={confirm}
              disabled={busy}
            >
              {busy ? "正在处理…" : guest ? "确认切换" : "确认退出"}
            </button>
          </footer>
        </Modal>
      )}
    </>
  );
}

export function WorkspaceHeader({
  email,
  guest,
  onError,
  unconfirmed,
}: {
  email: string;
  guest: boolean;
  onError: (error: string) => void;
  unconfirmed?: boolean;
}) {
  const cloud = useCloud();
  async function logout() {
    try {
      if (cloud) {
        await cloud.engine.logout();
        return;
      }
      await request("/api/auth/logout", "POST", {});
      window.location.replace("/login");
    } catch (e) {
      onError(message(e));
    }
  }
  return (
    <header className="shell-head">
      <div className="head-inner">
        <Brand />
        <div className="header-tools">
          <Identity guest={guest} email={email} unconfirmed={unconfirmed} />
          <ThemeToggle />
          <ExitButton guest={guest} onConfirm={guest ? leaveGuest : logout} />
        </div>
      </div>
    </header>
  );
}
export function WorkspaceFrame({
  view,
  email,
  children,
  guest = false,
}: {
  view: View;
  email: string;
  children: ReactNode;
  guest?: boolean;
}) {
  const [error, setError] = useState("");
  return (
    <div className="library-page">
      <WorkspaceHeader email={email} guest={guest} onError={setError} />
      <div className="shell">
        <aside className="side">
          <WorkspaceNav view={view} guest={guest} />
        </aside>
        <main className="library-main">
          {!guest && <SyncNotice />}
          {error && (
            <p role="alert" className="warn-line">
              {error}
            </p>
          )}
          {children}
        </main>
      </div>
      <WorkspaceNav view={view} mobile guest={guest} />
    </div>
  );
}
