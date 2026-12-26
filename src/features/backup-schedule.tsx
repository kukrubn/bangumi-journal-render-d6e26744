"use client";
import { useEffect, useMemo } from "react";
import { useCloud, useCloudState } from "./cloud";
import { canCapture, captureBackup, type BackupOwner } from "@/lib/offline/backup-history";

export function useBackupOwner(guest: boolean) {
  const cloud = useCloud();
  const state = useCloudState();
  const uid = state?.data?.owner.uid,
    scope = state?.data?.scope;
  return useMemo<BackupOwner | null>(
    () =>
      guest
        ? { guest: true }
        : cloud && uid && scope
          ? { guest: false, uid, scope, engine: cloud.engine }
          : null,
    [cloud, guest, uid, scope],
  );
}

// No background service. Only a visible, trusted workspace can start a backup.
// A successful cloud sync also rechecks a due backup skipped while offline.
export function BackupSchedule({ guest = false }: { guest?: boolean }) {
  const owner = useBackupOwner(guest);
  const ready = !!owner && canCapture(owner);
  useEffect(() => {
    if (!owner || !ready) return;
    const check = () => {
      if (!document.hidden)
        void captureBackup(owner).catch(() => {
          /* The settings panel shows the last error. */
        });
    };
    const timer = window.setInterval(check, 60_000);
    window.addEventListener("pageshow", check);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    check();
    return () => {
      clearInterval(timer);
      window.removeEventListener("pageshow", check);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [owner, ready]);
  return null;
}
