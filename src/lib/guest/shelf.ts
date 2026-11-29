import { operationId } from "../domain/operation-id.ts";
import {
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

export function readShelf(state: GuestState) {
  const t = state.tables;
  const index: JournalIndex = {
    notes: {},
    links: {},
    assignments: {},
    episodes: {},
    tags: t.personal_tags
      .map(({ id, name }) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, "zh-CN")),
  };
  for (const n of [...t.notes].sort((a, b) => b.created_at.localeCompare(a.created_at)))
    (index.notes[n.entry_id] ??= []).push(n);
  for (const l of [...t.watch_links].sort((a, b) => a.created_at.localeCompare(b.created_at)))
    (index.links[l.entry_id] ??= []).push(l);
  for (const a of t.entry_tags) (index.assignments[a.entry_id] ??= []).push(a.tag_id);
  for (const e of [...t.episode_schedule].sort((a, b) => a.sort_no - b.sort_no))
    (index.episodes[e.entry_id] ??= []).push(e);
  return { entries: t.library_entries.map(viewEntry), index };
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
export function importSource(state: GuestState, source: SourceSubject) {
  let row = state.tables.library_entries.find((e) => e.bangumi_id === source.bangumi_id);
  const created = !row;
  if (!row) {
    row = createEntry(state, operationId(), cleanManual(source));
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
    const values = cleanManual(p.values);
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
  t.entry_tags = t.entry_tags.filter((a) => a.entry_id !== row.id);
  t.watch_links = t.watch_links.filter((l) => l.entry_id !== row.id);
  t.notes = t.notes.filter((n) => n.entry_id !== row.id);
  t.episode_schedule = t.episode_schedule.filter((e) => e.entry_id !== row.id);
  for (const key of Object.keys(state.receipts))
    if (key.startsWith(row.id + "/")) delete state.receipts[key];
  state.revision++;
  return { id: row.id };
}
export function progress(
  state: GuestState,
  row: LocalEntry,
  requestId: unknown,
  undo: boolean,
  now = Date.now(),
) {
  const token = uuid(requestId);
  const key = row.id + "/" + token;
  let receipt = state.receipts[key] as Receipt | undefined;
  if (undo) {
    if (receipt?.undone) return { entry: viewEntry(row) };
    if (!receipt?.advanced || receipt.versionAfter !== row.version || now - receipt.time > 120000) {
      throw new AppError(409, "无法撤销：进度已变化或已超时，请刷新查看");
    }
    Object.assign(row, receipt.before);
    changed(row);
    receipt.undone = true;
    state.revision++;
    return { entry: viewEntry(row) };
  }
  const replayed = Boolean(receipt);
  if (!receipt) {
    const { watch_status, watched_episodes, last_watched_at } = row;
    const advanced = row.total_episodes === null || watched_episodes < row.total_episodes;
    if (advanced) {
      if (watched_episodes >= 2147483647) throw new AppError(422, "已看集数超出有效范围");
      row.watched_episodes++;
      if (watch_status === "planned") row.watch_status = "watching";
      row.last_watched_at = new Date(now).toISOString();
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
