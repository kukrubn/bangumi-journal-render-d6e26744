import { importStatus, parseSubjectId, type SourceSubject } from "../domain/bangumi.ts";
import { AppError, integer, optionalText, record, uuid } from "../domain/library.ts";
import { minutesPerEpisode, summarize } from "../domain/dashboard.ts";
import { rankDurations } from "../domain/duration.ts";
import { cleanProfile, defaultProfile } from "../domain/profile.ts";
import { scheduleFresh } from "../domain/schedule.ts";
import type { collectEpisodes } from "../domain/schedule.ts";
import { restore } from "./backup.ts";
import { journal, replaceEpisodes } from "./journal.ts";
import {
  byId,
  changed,
  edit,
  importSource,
  indexEpisodes,
  manual,
  progress,
  saveHistory,
  saveOrganizer,
  readShelf,
  remove,
  stamps,
  verifyVersion,
  viewEntry,
} from "./shelf.ts";
import { withGuest, type GuestState } from "./store.ts";

async function catalog<T>(suffix: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch("/api/guest/catalog/" + suffix, {
    method: "GET",
    credentials: "omit",
    referrerPolicy: "no-referrer",
    redirect: "error",
    signal,
    cache: "no-store",
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result)
    throw new AppError(
      response.status,
      result?.error || "公开番剧资料读取失败",
      Number(response.headers.get("Retry-After")) || undefined,
    );
  return result;
}
function subject(id: number, signal?: AbortSignal) {
  return catalog<{ subject: SourceSubject }>("subjects/" + id, signal);
}
function dashboard(state: GuestState, method: string, p: Record<string, unknown>) {
  const rows = state.tables.user_settings;
  let settings = rows[0];
  if (method === "GET")
    return {
      stats: summarize(state.tables.library_entries),
      books: settings?.organizer?.books ?? [],
      events: state.tables.watch_events,
      ranking: rankDurations(state.tables.library_entries, indexEpisodes(state)),
      minutes: settings?.minutes_per_episode ?? 24,
      version: settings?.version ?? null,
    };
  if (method !== "PATCH") throw new AppError(405, "不支持此看板操作");
  const minutes = minutesPerEpisode(p.minutes);
  if (settings) {
    verifyVersion(settings.version, p.version);
    settings.minutes_per_episode = minutes;
    changed(settings);
  } else {
    if (p.version !== null) throw new AppError(409, "请刷新后重试");
    settings = { ...stamps(), theme: "system", minutes_per_episode: minutes, organizer: null };
    rows.push(settings);
  }
  state.revision++;
  return { minutes, version: settings.version };
}

export async function guestRequest(
  path: string,
  method: string,
  data?: unknown,
  signal?: AbortSignal,
): Promise<unknown> {
  signal?.throwIfAborted();
  const p = data === undefined ? {} : record(data);
  if (path === "/api/account" && (method === "GET" || method === "PATCH")) {
    return withGuest(method === "PATCH", state => {
      if (method === "PATCH") {
        state.profile = cleanProfile(p);
        state.revision++;
      }
      return {supported:true, profile:state.profile ?? defaultProfile};
    });
  }
  if (path === "/api/bangumi/search" && method === "POST") {
    const q = optionalText(p.keyword);
    if (!q || q.length > 160) throw new AppError(422, "搜索词须为 1–160 个字符");
    const offset = integer(p.offset, 0, 2147483647, "分页位置") ?? 0;
    return catalog("search?" + new URLSearchParams({ q, offset: String(offset) }), signal);
  }
  const sourcePath = /^\/api\/bangumi\/subjects\/(\d+)$/.exec(path);
  if (sourcePath && method === "GET") return subject(parseSubjectId(sourcePath[1]), signal);
  if (path === "/api/library/import" && method === "POST") {
    const status = importStatus(p.status);
    const result = await subject(parseSubjectId(p.subjectId), signal);
    return withGuest(true, (state) => importSource(state, result.subject, status));
  }
  if (path === "/api/library/organizer" && method === "PATCH")
    return withGuest(true, (state) => saveOrganizer(state, p));
  if (path === "/api/library") {
    if (method === "GET") return withGuest(false, readShelf);
    if (method === "POST") return withGuest(true, (state) => manual(state, p));
  }
  if (path === "/api/dashboard")
    return withGuest(method !== "GET", (state) => dashboard(state, method, p));
  if (path === "/api/backup" && method === "POST")
    return withGuest(p.action === "apply", (state) => restore(state, p));
  const entryRoute =
    /^\/api\/library\/([a-f\d-]+)(?:\/(journal|progress|history|schedule|metadata))?$/.exec(path);
  if (!entryRoute) throw new AppError(403, "此功能需要登录云端账号");
  const id = uuid(entryRoute[1]);
  const action = entryRoute[2];
  if (method === "POST" && (action === "metadata" || action === "schedule")) {
    const initial = await withGuest(false, (state) => byId(state, id));
    if (!initial.bangumi_id) throw new AppError(422, "手动条目没有 Bangumi 章节资料");
    if (action === "metadata") {
      const result = await subject(initial.bangumi_id, signal);
      return withGuest(true, (state) => {
        if (byId(state, id).bangumi_id !== result.subject.bangumi_id)
          throw new AppError(409, "条目来源已更改");
        return importSource(state, result.subject);
      });
    }
    if (!p.force && scheduleFresh(viewEntry(initial), Date.now())) return { saved: false };
    const result = await catalog<{
      episodes: Awaited<ReturnType<typeof collectEpisodes>>;
      day: number | null;
    }>("subjects/" + initial.bangumi_id + "/episodes", signal);
    return withGuest(true, (state) => {
      const row = byId(state, id);
      if (row.bangumi_id !== initial.bangumi_id) throw new AppError(409, "条目来源已更改");
      return replaceEpisodes(state, row, initial.schedule_fetched_at, result.episodes, result.day);
    });
  }
  return withGuest(true, (state) => {
    const row = byId(state, id);
    if (!action && method === "PATCH") return edit(state, row, p);
    if (!action && method === "DELETE") return remove(state, row, p.version);
    if (action === "journal") return journal(state, id, method, p);
    if (action === "history" && method === "POST") return saveHistory(state, row, p);
    if (action === "progress" && ["POST", "DELETE"].includes(method))
      return progress(state, row, p.requestId, method === "DELETE");
    throw new AppError(405, "本机片单不支持此操作");
  });
}

export const loadGuestCsv = () => import("../domain/backup-csv.ts");

export async function exportGuestFile(format: "json" | "csv" | "zip") {
  const tables = await withGuest(false, (state) => state.tables);
  const stamp = new Date().toISOString();
  const name = "bangumi-journal-local-" + stamp.slice(0, 10) + "." + format;
  if (format === "json")
    return {
      name,
      blob: new Blob([JSON.stringify({ schemaVersion: 2, exportedAt: stamp, tables }, null, 2)], {
        type: "application/json;charset=utf-8",
      }),
    };
  const { libraryCsv, fullCsvZip } = await loadGuestCsv();
  const blob =
    format === "csv"
      ? new Blob([libraryCsv(tables)], { type: "text/csv;charset=utf-8" })
      : new Blob([new Uint8Array(fullCsvZip(tables))], { type: "application/zip" });
  return { name, blob };
}
