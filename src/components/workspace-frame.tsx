"use client";
import Link from "next/link";
import { Archive, CalendarDays, ChartColumn, Settings, LogOut, MonitorSmartphone } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Brand } from "./brand";
import { ThemeToggle } from "./theme-toggle";
import { request, message } from "@/lib/client";
import { displayLoginName } from "@/lib/domain/member-login";
import { leaveGuest } from "@/lib/guest-mode";

const pages = [
  { view: "library", name: "我的片单", short: "片单", icon: Archive },
  { view: "calendar", name: "放送周表", short: "周表", icon: CalendarDays },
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
  return (
    <nav
      className={mobile ? "bottom-nav" : "view-nav"}
      aria-label={mobile ? "快捷操作" : "应用导航"}
    >
      {pages.map(({ view: key, name, short, icon: Icon }) => {
        const current = view === key;
        const content = <><Icon size={mobile ? 19 : 17} />{mobile ? short : name}</>;
        if (guest)
          return <a key={key} href={key === "library" ? "/guest" : "/guest/" + key}
            aria-current={current ? "page" : undefined}
            onClick={current && onCurrent ? e => { e.preventDefault(); onCurrent(); } : undefined}
          >{content}</a>;
        return <Link key={key} href={"/" + key} aria-current={current ? "page" : undefined}
          onClick={current ? onCurrent : undefined}>{content}</Link>;
      })}
    </nav>
  );
}
export function WorkspaceHeader({email, guest, onError}: {
  email: string; guest: boolean; onError: (error: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  async function logout() {
    if (guest) { leaveGuest(); return; }
    setBusy(true);
    try {
      await request("/api/auth/logout", "POST", {});
      window.location.replace("/login");
    } catch (e) {
      onError(message(e));
      setBusy(false);
    }
  }
  return (
      <header className="shell-head">
        <div className="head-inner">
          <Brand />
          <div className="header-tools">
            {guest ? <span className="guest-identity"><MonitorSmartphone size={15} />本机片单</span>
              : <span className="account">{displayLoginName(email)}</span>}
            <ThemeToggle />
            <button className="icon-btn" disabled={busy} onClick={logout}
              title={guest ? "切换到云端账号" : "退出登录"} aria-label={guest ? "切换到云端账号" : "退出登录"}>
              <LogOut size={18} />
            </button>
          </div>
        </div>
      </header>
  );
}
export function WorkspaceFrame({view, email, children, guest = false}: {
  view: View; email: string; children: ReactNode; guest?: boolean;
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
