import { operationId } from "../domain/operation-id.ts";
import { parseOrganizer } from "../domain/organizer.ts";
import { historyResult, watchRange } from "../domain/history.ts";
import {
  shanghaiDay,
  cleanManual,
  integer,
  manualLocks,
  metadataFields,
  uuid,
  version,
  AppError,
} from "../domain/library.ts";
import { mergeSource, type SourceSubject } from "../domain/bangumi.ts";
import type { JournalIndex } from "../domain/journal.ts";
import { guestOwner, type GuestState, type LocalEntry, type Receipt } from "./store.ts";

export function stamps() {
  const now = new Date().toISOString();
  return { created_at: now, updated_at: now, version: 1 };
}
export function changed(row: { version: number; updated_at: string }) {
  row.version++;
  row.updated_at = new Date().toISOString();
}
export function verifyVersion(actual: number, expected: unknown) {
  if (actual !== version(expected)) throw new AppError(409, "记录已更改，请刷新后重试");
}
export function byId(state: GuestState, id: string) {
  const row = state.tables.library_entries.find((e) => e.id === uuid(id));
  if (!row) throw new AppError(404, "这部番已被移除");
  return row;
}
export const viewEntry = (row: LocalEntry) => ({ ...row, owner_id: guestOwner });
const completion = (row: LocalEntry) =>
  row.total_episodes !== null &&
  row.watched_episodes === row.total_episodes &&
  row.watch_status !== "completed";

export function indexEpisodes(state: GuestState) {
  const episodes: JournalIndex["episodes"] = {};
  for (const ep of [...state.tables.episode_schedule].sort((a, b) => a.sort_no - b.sort_no))
    (episodes[ep.entry_id] ??= []).push(ep);
  return episodes;
}
export function saveOrganizer(state: GuestState, p: Record<string, unknown>) {
  const organizer = parseOrganizer(p.organizer);
  const rows = state.tables.user_settings;
  const current = rows[0];
  if (current) {
    if (p.version === null) throw new AppError(409, "另一窗口已修改设置，请刷新后重试");
    verifyVersion(current.version, p.version);
    if (!organizer.books && current.organizer?.books) {
      organizer.books = current.organizer.books;
      parseOrganizer(organizer);
    }
    current.organizer = organizer;
    changed(current);
  } else {
    if (p.version !== null) throw new AppError(409, "设置已变化，请刷新后重试");
    rows.push({ ...stamps(), theme: "system", minutes_per_episode: 24, organizer });
  }
  state.revision++;
  return { settingsVersion: rows[0].version, minutes: rows[0].minutes_per_episode, organizer };
}

export function readShelf(state: GuestState) {
  const t = state.tables;
  const index: JournalIndex = {
    notes: {},
    links: {},
    assignments: {},
    episodes: indexEpisodes(state),
    watch_events: t.watch_events,
    tags: t.personal_tags
      .map(({ id, name }) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, "zh-CN")),
  };
  for (const n of [...t.notes].sort((a, b) => b.created_at.localeCompare(a.created_at)))
    (index.notes[n.entry_id] ??= []).push(n);
  for (const l of [...t.watch_links].sort((a, b) => a.created_at.localeCompare(b.created_at)))
    (index.links[l.entry_id] ??= []).push(l);
  for (const a of t.entry_tags) (index.assignments[a.entry_id] ??= []).push(a.tag_id);
  const settings = t.user_settings[0];
  return {
    entries: t.library_entries.map(viewEntry), index,
    minutes: settings?.minutes_per_episode ?? 24,
    settingsVersion: settings?.version ?? null,
    organizer: settings?.organizer ?? null,
  };
}
function createEntry(state: GuestState, id: string, values: ReturnType<typeof cleanManual>) {
  const row: LocalEntry = {
    ...stamps(),
    id,
    bangumi_id: null,
    calendar_seen_on: null,
    schedule_fetched_at: null,
    metadata_fetched_at: null,
    locked_fields: manualLocks(values),
    last_watched_at: values.watched_episodes ? new Date().toISOString() : null,
    ...values,
  };
  state.tables.library_entries.push(row);
  state.revision++;
  return row;
}
export function manual(state: GuestState, p: Record<string, unknown>) {
  const id = uuid(p.id);
  const row =
    state.tables.library_entries.find((e) => e.id === id) ??
    createEntry(state, id, cleanManual(p.values));
  return { entry: viewEntry(row), suggestCompletion: completion(row) };
}
export function importSource(state: GuestState, source: SourceSubject, watch_status: "planned" | "watching" = "planned") {
  let row = state.tables.library_entries.find((e) => e.bangumi_id === source.bangumi_id);
  const created = !row;
  if (!row) {
    row = createEntry(state, operationId(), cleanManual({ ...source, watch_status }));
    Object.assign(row, source, {
      locked_fields: [],
      metadata_fetched_at: new Date().toISOString(),
    });
  } else {
    const patch: Partial<LocalEntry> = mergeSource(viewEntry(row), source);
    if (source.calendar_seen_on && source.calendar_seen_on !== row.calendar_seen_on)
      patch.calendar_seen_on = source.calendar_seen_on;
    if (Object.keys(patch).length || !row.metadata_fetched_at) {
      Object.assign(row, patch, { metadata_fetched_at: new Date().toISOString() });
      changed(row);
      state.revision++;
    }
  }
  return { entry: viewEntry(row), created };
}
export function edit(state: GuestState, row: LocalEntry, p: Record<string, unknown>) {
  verifyVersion(row.version, p.version);
  let suggestCompletion = false;
  if (p.intent === "complete") {
    if (!completion(row)) throw new AppError(409, "观看进度已变化，请刷新后重试");
    row.watch_status = "completed";
    row.personal_rating = integer(p.rating, 1, 10, "评分");
  } else {
    const values = cleanManual(p.values, row);
    const unlock = Array.isArray(p.unlock)
      ? metadataFields.filter((k) => (p.unlock as unknown[]).includes(k))
      : [];
    const locks = manualLocks(values, viewEntry(row), unlock);
    const progressed = values.watched_episodes !== row.watched_episodes;
    Object.assign(row, values, { locked_fields: locks });
    if (progressed) {
      row.last_watched_at = new Date().toISOString();
      suggestCompletion = completion(row);
    }
  }
  changed(row);
  state.revision++;
  return { entry: viewEntry(row), suggestCompletion };
}
export function remove(state: GuestState, row: LocalEntry, expected: unknown) {
  verifyVersion(row.version, expected);
  const t = state.tables;
  t.library_entries = t.library_entries.filter((e) => e.id !== row.id);
  t.watch_events = t.watch_events.filter((event) => event.entry_id !== row.id);
  t.entry_tags = t.entry_tags.filter((a) => a.entry_id !== row.id);
  t.watch_links = t.watch_links.filter((l) => l.entry_id !== row.id);
  t.notes = t.notes.filter((n) => n.entry_id !== row.id);
  t.episode_schedule = t.episode_schedule.filter((e) => e.entry_id !== row.id);
  for (const key of Object.keys(state.receipts))
    if (key.startsWith(row.id + "/")) delete state.receipts[key];
  state.revision++;
  return { id: row.id };
}
export function saveHistory(state: GuestState, row: LocalEntry, input: Record<string, unknown>) {
  const now = new Date(),
    today = shanghaiDay(now);
  const p = watchRange(input, today);
  verifyVersion(row.version, p.version);
  const events = state.tables.watch_events.filter((e) => e.entry_id === row.id);
  const at = (p.day === today ? now : new Date(p.day + "T12:00:00+08:00")).toISOString();
  let affected = 0;
  if (p.mode === "correct") {
    const event = events.find((e) => e.id === p.eventId && e.episode_number === p.first);
    if (!event) throw new AppError(409, "记录已变化，请刷新重试");
    if (shanghaiDay(new Date(event.watched_at)) !== p.day) {
      const wasLatest = row.last_watched_at === event.watched_at;
      event.watched_at = at;
      if (wasLatest)
        row.last_watched_at = events.reduce(
          (a, e) => (Date.parse(a) > Date.parse(e.watched_at) ? a : e.watched_at),
          at,
        );
      affected++;
    }
  } else {
    if (p.mode === "advance") {
      if (
        p.first !== row.watched_episodes + 1 ||
        (row.total_episodes !== null && p.last > row.total_episodes)
      )
        throw new AppError(422, "请从下一集开始，不能超过总集数");
      row.watched_episodes = p.last;
      if (row.watch_status === "planned") row.watch_status = "watching";
    } else if (p.last > row.watched_episodes) throw new AppError(422, "只能补录已经看过的集数");
    const existing = new Set(events.map((e) => e.episode_number));
    for (let n = p.first; n <= p.last; n++) {
      if (p.mode === "history" && existing.has(n)) continue;
      state.tables.watch_events.push({
        id: operationId(),
        entry_id: row.id,
        episode_number: n,
        watched_at: at,
      });
      affected++;
    }
  }
  if (affected) {
    if (!row.last_watched_at || Date.parse(row.last_watched_at) < Date.parse(at))
      row.last_watched_at = at;
    changed(row);
    state.revision++;
  }
  return historyResult(viewEntry(row), p.mode, affected, row.version);
}

export function progress(
  state: GuestState,
  row: LocalEntry,
  requestId: unknown,
  undo: boolean,
  now = Date.now(),
) {
  const token = uuid(requestId).toLowerCase();
  const key = row.id + "/" + token;
  let receipt = state.receipts[key] as Receipt | undefined;
  if (undo) {
    if (receipt?.undone) return { entry: viewEntry(row) };
    if (!receipt?.advanced || receipt.versionAfter !== row.version || now - receipt.time > 120000) {
      throw new AppError(409, "无法撤销：进度已变化或已超时，请刷新查看");
    }
    Object.assign(row, receipt.before);
    changed(row);
    state.tables.watch_events = state.tables.watch_events.filter(
      (event) => event.entry_id !== row.id || event.id !== token,
    );
    receipt.undone = true;
    state.revision++;
    return { entry: viewEntry(row) };
  }
  const replayed = Boolean(receipt);
  if (!receipt) {
    // A restored event keeps its operation ID even though undo receipts are device-local.
    const restored = state.tables.watch_events.find((event) => event.id === token);
    if (restored) {
      if (restored.entry_id !== row.id) throw new AppError(409, "操作标识已用于另一部番");
      return { entry: viewEntry(row), advanced: true, replayed: true, suggestCompletion: false };
    }
    const { watch_status, watched_episodes, last_watched_at } = row;
    const advanced = row.total_episodes === null || watched_episodes < row.total_episodes;
    if (advanced) {
      if (watched_episodes >= 2147483647) throw new AppError(422, "已看集数超出有效范围");
      row.watched_episodes++;
      if (watch_status === "planned") row.watch_status = "watching";
      row.last_watched_at = new Date(now).toISOString();
      state.tables.watch_events.push({
        id: token,
        entry_id: row.id,
        episode_number: row.watched_episodes,
        watched_at: row.last_watched_at,
      });
      changed(row);
    }
    receipt = {
      before: { watch_status, watched_episodes, last_watched_at },
      time: now,
      versionAfter: row.version,
      advanced,
      undone: false,
    };
    state.receipts[key] = receipt;
    state.revision++;
  }
  const current = !receipt.undone && receipt.versionAfter === row.version;
  return {
    entry: viewEntry(row),
    advanced: receipt.advanced && !receipt.undone,
    replayed,
    suggestCompletion: receipt.advanced && current && completion(row),
    undoRequestId: current && receipt.advanced && now - receipt.time <= 120000 ? token : undefined,
  };
}
