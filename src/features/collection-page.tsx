"use client";
import {
  Activity,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { WorkspaceFrame } from "@/components/workspace-frame";
import { RoomSettings } from "./media-room";
import { AppearanceSettings } from "@/components/appearance-controls";
import { shanghaiDay } from "@/lib/domain/library";
import { summarize } from "@/lib/domain/dashboard";
import { rankDurations } from "@/lib/domain/duration";
import { displayLoginName } from "@/lib/domain/member-login";
import type { Identity, Shelf } from "@/lib/domain/shelf-sync";
import { ShelfEngine } from "@/lib/offline/engine";
import { marker } from "@/lib/offline/session";
import { guestCookie } from "@/lib/guest-mode";
import { CloudContext, useCloud, useCloudState, type View } from "./cloud";
import { Library } from "./library";
import { Dashboard } from "./dashboard";
import { ProfilePanel, PasswordPanel } from "./account-panel";
import { InvitePanel } from "./invite-panel";
import { InstallApp } from "./pwa-install";
import { BackupPanel } from "./backup-panel";
import { BackupSchedule } from "./backup-schedule";
import { SyncPanel } from "./sync-panel";
import { About } from "./web-update";
import "@/app/settings/settings.css";

const labels = {
  library: "兴趣空间",
  calendar: "追番日历",
  dashboard: "统计看板",
  settings: "设置与数据",
};
const Collection = memo(Library);
function Statistics({ shelf }: { shelf: Shelf }) {
  const data = useMemo(
    () => ({
      stats: summarize(shelf.entries),
      books: shelf.organizer?.books ?? [],
      events: shelf.index.watch_events ?? [],
      ranking: rankDurations(shelf.entries, shelf.index.episodes),
      minutes: shelf.minutes,
      version: shelf.settingsVersion,
    }),
    [shelf],
  );
  return <Dashboard initial={data} live />;
}
function Settings({ owner }: { owner: Identity }) {
  const cloud = useCloud()!;
  const state = useCloudState()!;
  const canWrite = !state.offline && !state.pending.length;
  const changed = () => void cloud.engine.refresh();
  return (
    <div className="settings-page">
      <h1>设置与数据</h1>
      <section className="account-settings">
        <h2>我的账号</h2>
        <p>
          登录名 <strong>{displayLoginName(owner.email)}</strong>
        </p>
        {owner.siteAccount && !state.offline && <ProfilePanel />}
        {canWrite && owner.siteAccount && <PasswordPanel />}
        {canWrite && owner.admin && <PasswordPanel issue />}
        <a className="btn neutral guest-switch" href="/guest">
          切换到本机片单
        </a>
      </section>
      <AppearanceSettings />
      <RoomSettings />
      {owner.admin && !state.offline && <InvitePanel />}
      {canWrite ? (
        <>
          <SyncPanel onChange={changed} />
          <BackupPanel onRestored={changed} />
        </>
      ) : (
        <p className="warn-line">联网并完成同步后可导入收藏、备份数据或管理密码。</p>
      )}
      <About />
      <InstallApp />
    </div>
  );
}

// This shell is identical for all users. No personal data is placed in the
// page HTML, RSC payload, service worker or shared HTTP cache.
export function CollectionPage({ view: initial }: { view: View }) {
  const [engine] = useState(() => new ShelfEngine());
  const state = useSyncExternalStore(engine.subscribe, engine.get, engine.get);
  const [view, setView] = useState(initial);
  const positions = useRef<Partial<Record<View, number>>>({});
  const current = useRef(initial);
  const [collection, setCollection] = useState<"library" | "calendar" | null>(
    initial === "library" || initial === "calendar" ? initial : null,
  );
  const move = useCallback((next: View) => {
    if (next === current.current) {
      window.scrollTo(0, 0);
      return;
    }
    positions.current[current.current] = window.scrollY;
    current.current = next;
    if (next === "calendar" || next === "library") setCollection(next);
    setView(next);
  }, []);
  const go = useCallback(
    (next: View) => {
      if (current.current !== next) window.history.pushState(null, "", "/" + next);
      move(next);
    },
    [move],
  );
  const provider = useMemo(() => ({ engine, go }), [engine, go]);
  useLayoutEffect(() => {
    document.title = labels[view] + " · 番剧手账";
    const top = positions.current[view] ?? 0;
    const restore = () => window.scrollTo({ top, behavior: "instant" });
    restore();
    // A remounted variable-height grid sets its spacer after measuring the
    // first row. Browsers clamp an early scroll to the pre-measurement height.
    if (top && Math.abs(window.scrollY - top) > 1) {
      const frame = requestAnimationFrame(restore);
      return () => cancelAnimationFrame(frame);
    }
  }, [view]);
  useEffect(() => {
    if (initial === "library" && marker(guestCookie) === "1") {
      location.replace("/guest");
      return;
    }
    const stop = engine.start();
    const restore = history.scrollRestoration;
    history.scrollRestoration = "manual";
    const back = () => {
      const next = location.pathname.slice(1);
      if (Object.hasOwn(labels, next)) move(next as View);
    };
    window.addEventListener("popstate", back);
    return () => {
      stop();
      history.scrollRestoration = restore;
      window.removeEventListener("popstate", back);
    };
  }, [engine, move, initial]);

  if (!state.data) {
    const error = state.offline ? "当前设备没有可用的云端缓存，请联网打开一次。" : state.error;
    return (
      <main className="service-error shelf-launch" aria-busy={state.busy}>
        <h1>番剧手账</h1>
        {error ? (
          <>
            <p role="alert">{error}</p>
            <button className="btn primary" onClick={() => engine.refresh(true)}>
              重新加载
            </button>
            <a className="btn neutral" href="/guest">
              打开本机片单
            </a>
            <a className="btn neutral" href="/login">
              返回登录
            </a>
          </>
        ) : (
          <p role="status">正在打开片单…</p>
        )}
      </main>
    );
  }
  const { owner, shelf } = state.data;
  return (
    <CloudContext.Provider value={provider}>
      <BackupSchedule />
      {collection && (
        <Activity mode={view === collection ? "visible" : "hidden"}>
          <Collection
            initial={shelf.entries}
            initialIndex={shelf.index}
            initialPreferences={shelf}
            initialDay={shanghaiDay()}
            view={collection}
            ownerId={owner.uid}
            progressConflict={
              state.pending.find(
                (p) => p.failure && p.action.kind !== "note" && p.action.kind !== "reading",
              )?.action.entryId
            }
            email={owner.email}
            pauseSchedule={
              state.offline || state.pending.length > 0 || !!state.error || state.source !== "network"
            }
          />
        </Activity>
      )}
      {(view === "dashboard" || view === "settings") && (
        <WorkspaceFrame view={view} email={owner.email}>
          {view === "dashboard" ? <Statistics shelf={shelf} /> : <Settings owner={owner} />}
        </WorkspaceFrame>
      )}
    </CloudContext.Provider>
  );
}
