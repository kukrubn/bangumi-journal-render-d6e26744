"use client";
import { useEffect, useState } from "react";
import { ExitButton, WorkspaceFrame } from "@/components/workspace-frame";
import { RoomSettings } from "./media-room";
import { AppearanceSettings } from "@/components/appearance-controls";
import { message, request } from "@/lib/client";
import { leaveGuest, preferGuest } from "@/lib/guest-mode";
import { exportGuestFile, loadGuestCsv } from "@/lib/guest/transport";
import { shanghaiDay, type Entry } from "@/lib/domain/library";
import type { JournalIndex } from "@/lib/domain/journal";
import type { DashboardData } from "@/lib/domain/dashboard";
import type { Preferences } from "@/lib/domain/organizer";
import { Library } from "./library";
import { Dashboard } from "./dashboard";
import { BackupPanel } from "./backup-panel";
import { BackupSchedule } from "./backup-schedule";
import { InstallApp } from "./pwa-install";
import { ProfilePanel } from "./account-panel";
import { About } from "./web-update";

export function GuestLaunchPreference() {
  useEffect(() => {
    preferGuest(true);
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) {
      void Promise.all([navigator.serviceWorker.ready, loadGuestCsv()])
        .then(([{ active }]) => {
          const assets = performance
            .getEntriesByType("resource")
            .map((r) => r.name)
            .filter((url) => url.startsWith(location.origin + "/_next/static/"));
          active?.postMessage({ type: "prepare-guest", assets });
        })
        .catch(() => {});
    }
  }, []);
  return <BackupSchedule guest />;
}

type Shelf = { entries: Entry[]; index: JournalIndex } & Preferences;
type View = "library" | "calendar" | "dashboard";

export function GuestScreen({ view }: { view: View }) {
  const [shelf, setShelf] = useState<Shelf | null>(null);
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const load =
      view === "dashboard"
        ? request<DashboardData>("/api/dashboard", "GET", undefined, controller.signal).then((data) => {
            if (!controller.signal.aborted) setDashboard(data);
          })
        : request<Shelf>("/api/library", "GET", undefined, controller.signal).then((data) => {
            if (!controller.signal.aborted) setShelf(data);
          });
    load.catch((e) => {
      if (!controller.signal.aborted) setError(message(e));
    });
    return () => controller.abort();
  }, [view, attempt]);

  if (view !== "dashboard" && shelf)
    return (
      <Library
        guest
        view={view}
        initial={shelf.entries}
        initialIndex={shelf.index}
        initialPreferences={shelf}
        initialDay={shanghaiDay()}
        ownerId="local-guest"
        email=""
      />
    );
  return (
    <WorkspaceFrame guest view={view} email="">
      {view === "dashboard" && dashboard ? (
        <Dashboard initial={dashboard} />
      ) : error ? (
        <div className="warn-line" role="alert">
          {error}
          <button
            className="text-button"
            onClick={() => {
              setError("");
              retry((n) => n + 1);
            }}
          >
            重试
          </button>
        </div>
      ) : (
        <p role="status">正在读取本机片单…</p>
      )}
    </WorkspaceFrame>
  );
}

export function GuestSettings() {
  return (
    <WorkspaceFrame guest view="settings" email="">
      <div className="settings-page">
        <h1>设置与数据</h1>
        <section className="account-settings">
          <h2>本机片单</h2>
          <ProfilePanel />
          <p>片单仅保存在当前浏览器或 App。清除网站数据或卸载前，请先导出 JSON 备份。</p>
          <ExitButton guest expanded onConfirm={leaveGuest} />
        </section>
        <AppearanceSettings />
        <RoomSettings />
        <BackupPanel exportLocal={exportGuestFile} />
        <About />
        <InstallApp />
      </div>
    </WorkspaceFrame>
  );
}
