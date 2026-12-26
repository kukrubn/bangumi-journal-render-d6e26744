import assert from "node:assert/strict";
import test from "node:test";
import { AppError, shanghaiDay } from "../src/lib/domain/library.ts";
import { emptyGuest, upgradeGuest } from "../src/lib/guest/store.ts";
import { edit, manual, progress, readShelf, remove } from "../src/lib/guest/shelf.ts";
import { journal } from "../src/lib/guest/journal.ts";
import { restore } from "../src/lib/guest/backup.ts";
import { guestRequest } from "../src/lib/guest/transport.ts";
import { importSource, saveHistory, saveOrganizer } from "../src/lib/guest/shelf.ts";
import { importStatus, normalizeSubject } from "../src/lib/domain/bangumi.ts";
import { emptyOrganizer } from "../src/lib/domain/organizer.ts";

const conflict = (e: unknown) => e instanceof AppError && e.status === 409;
const id = crypto.randomUUID(),
  token = crypto.randomUUID();
test("guest stale first write conflicts, and reminder changes preserve episode duration", () => {
  const state = emptyGuest();
  const organizer = emptyOrganizer();
  const first = saveOrganizer(state, { version: null, organizer });
  assert.equal(first.settingsVersion, 1);
  organizer.reminders.threshold = 3;
  assert.throws(() => saveOrganizer(state, { version: null, organizer }), conflict);
  assert.equal(readShelf(state).organizer?.reminders.threshold, 5);
  state.tables.user_settings[0].minutes_per_episode = 15;
  assert.equal(saveOrganizer(state, { version: 1, organizer }).minutes, 15);
  assert.equal(readShelf(state).organizer?.reminders.threshold, 3);
  assert.throws(() => saveOrganizer(state, { version: 1, organizer }), conflict);
  assert.equal(state.revision, 2);
});

test("quick collection sets status only on insert, preserving progress and settings on duplicate", () => {
  const state = emptyGuest();
  const subject = normalizeSubject({ id: 41, type: 2, name: "云端小镇", eps: 12 });
  const saved = importSource(state, subject, importStatus("watching"));
  assert.equal(saved.entry.watch_status, "watching");
  progress(state, state.tables.library_entries[0], crypto.randomUUID(), false);
  const repeated = importSource(state, subject, importStatus("planned"));
  assert.equal(repeated.created, false);
  assert.equal(repeated.entry.id, saved.entry.id);
  assert.equal(repeated.entry.watch_status, "watching");
  assert.equal(repeated.entry.watched_episodes, 1);
  assert.equal(state.tables.library_entries.length, 1);
  assert.throws(() => importStatus("completed"), AppError);
});
function shelf() {
  const state = emptyGuest();
  manual(state, {
    id,
    values: { title_cn: "本机测试", total_episodes: 2, watch_status: "planned" },
  });
  return { state, entry: state.tables.library_entries[0] };
}
test("batch progress, missing history and correction preserve existing dates and totals", () => {
  const {state,entry} = shelf();
  const range = {first:1,last:2,mode:"advance",day:"2025-04-02",version:entry.version};
  for (const invalid of [{last:3},{first:2},{day:"2025-02-29"},{day:"9999-12-31"},{last:501}])
    assert.throws(() => saveHistory(state,entry,{...range,...invalid}),AppError);
  const batch = saveHistory(state,entry,range);
  assert.equal(batch.affected,2);
  assert.equal(batch.entry.watch_status,"watching");
  assert.equal(batch.suggestCompletion,true);
  assert.throws(() => saveHistory(state,entry,range),conflict);
  const events = state.tables.watch_events;
  const original = events[0].watched_at;
  events.pop();
  const fill = {...range,mode:"history",day:"2025-04-03",version:entry.version};
  assert.equal(saveHistory(state,entry,fill).affected,1);
  assert.equal(events[0].watched_at,original);
  assert.equal(saveHistory(state,entry,{...fill,version:entry.version}).affected,0);
  const fix = {...fill,mode:"correct",last:1,version:entry.version,eventId:events[1].id};
  assert.throws(() => saveHistory(state,entry,fix),conflict);
  saveHistory(state,entry,{...fix,eventId:events[0].id});
  assert.equal(events.length,2);
  assert.equal(shanghaiDay(new Date(events[0].watched_at)),fill.day);
  assert.equal(entry.watched_episodes,2);
});
test("guest progress is idempotent, reverses planned→watching and refuses a stale undo", () => {
  const { state, entry } = shelf();
  const first = progress(state, entry, token, false, 1000);
  assert.equal(first.undoRequestId, token);
  assert.equal(entry.watch_status, "watching");
  assert.equal(progress(state, entry, token, false, 1100).entry.watched_episodes, 1);
  progress(state, entry, token, true, 1200);
  assert.equal(entry.watch_status, "planned");
  assert.equal(entry.last_watched_at, null);
  const savedVersion = entry.version;
  progress(state, entry, token, true, 1300);
  assert.equal(entry.version, savedVersion);
  const second = crypto.randomUUID();
  progress(state, entry, second, false, 2000);
  const third = crypto.randomUUID();
  progress(state, entry, third, false, 2100);
  const capped = progress(state, entry, crypto.randomUUID(), false, 2150);
  assert.equal(capped.advanced, false);
  assert.deepEqual(state.tables.watch_events.map((event) => event.id), [second, third]);
  assert.throws(() => progress(state, entry, second, true, 2200), conflict);
  edit(state, entry, { intent: "complete", version: entry.version, rating: 8 });
  assert.throws(() => progress(state, entry, third, true, 2300), conflict);
  assert.equal(entry.personal_rating, 8);
});
test("guest notes, links and tags roundtrip through account-independent JSON; restore checks revision", () => {
  const { state, entry } = shelf();
  journal(state, id, "POST", {
    kind: "note",
    id: crypto.randomUUID(),
    episode: 1,
    time: "1:23",
    body: "本地手记",
  });
  journal(state, id, "POST", {
    kind: "link",
    id: crypto.randomUUID(),
    label: "观看",
    url: "https://example.org/",
  });
  journal(state, id, "POST", { kind: "tag", name: "二刷" });
  journal(state, id, "POST", { kind: "tag", name: "二刷" });
  const file = {
    schemaVersion: 2,
    exportedAt: new Date().toISOString(),
    tables: structuredClone(state.tables),
  };
  assert.ok(!JSON.stringify(file).includes("owner_id"));
  const other = emptyGuest();
  const preview = restore(other, { action: "preview", file });
  assert.equal(preview.preview?.added, 5);
  restore(other, { action: "apply", file, revision: preview.revision });
  assert.deepEqual(readShelf(other), readShelf(state));
  assert.throws(
    () => restore(other, { action: "apply", file, revision: preview.revision }),
    conflict,
  );
  remove(state, entry, entry.version);
  assert.equal(state.tables.notes.length, 0);
  assert.equal(state.tables.entry_tags.length, 0);
  assert.equal(other.tables.notes.length, 1);
});
test("guest catalogue transmits only public lookup values and rejects requests to account APIs", async (t) => {
  const calls: { path: string; init?: RequestInit }[] = [];
  t.mock.method(globalThis, "fetch", async (path: string, init?: RequestInit) => {
    calls.push({ path, init });
    return Response.json({ data: [], nextOffset: null });
  });
  await guestRequest("/api/bangumi/search", "POST", {
    keyword: "日常",
    review: "private local note",
  });
  assert.equal(calls.length, 1);
  const outgoing = new URL(calls[0].path, "https://example.org");
  assert.equal(outgoing.pathname, "/api/guest/catalog/search");
  assert.equal(outgoing.searchParams.get("q"), "日常");
  assert.deepEqual([...outgoing.searchParams.keys()].sort(), ["offset", "q"]);
  assert.equal(calls[0].init?.body, undefined);
  assert.equal(calls[0].init?.credentials, "omit");
  for (const path of [
    "/api/auth/login",
    "/api/invites",
    "/api/sync/bangumi",
    "https://example.org/",
  ]) {
    await assert.rejects(
      guestRequest(path, "POST", { review: "private" }),
      (e: unknown) => e instanceof AppError && e.status === 403,
    );
  }
  assert.equal(calls.length, 1);
});

test("guest history begins with explicit progress, survives backups, and reverses by operation", () => {
  const { state, entry } = shelf();
  edit(state, entry, { version: entry.version, values: { ...entry, total_episodes: 9, watched_episodes: 6 } });
  const legacy = structuredClone(state);
  Reflect.deleteProperty(legacy.tables, "watch_events");
  Reflect.deleteProperty(legacy.tables.library_entries[0], "average_duration_seconds");
  const upgraded = upgradeGuest(legacy);
  assert.equal(upgraded.tables.library_entries[0].watched_episodes, 6);
  assert.equal(upgraded.tables.library_entries[0].average_duration_seconds, null);
  assert.deepEqual(readShelf(upgraded).index.watch_events, []);

  const before = Date.parse("2026-11-30T15:59:59Z");
  const after = before + 1000;
  const nextId = crypto.randomUUID();
  progress(state, entry, token, false, before);
  progress(state, entry, token, false, after);
  progress(state, entry, nextId, false, after);
  assert.deepEqual(state.tables.watch_events.map((event) => [
    event.episode_number, shanghaiDay(new Date(event.watched_at)),
  ]), [[7, "2026-11-30"], [8, "2026-12-01"]]);
  progress(state, entry, nextId, true, after + 1);
  progress(state, entry, nextId, true, after + 2);
  progress(state, entry, nextId, false, after + 3);
  assert.deepEqual(state.tables.watch_events.map((event) => event.id), [token]);

  const file = { schemaVersion: 2, exportedAt: new Date().toISOString(), tables: structuredClone(state.tables) };
  const target = emptyGuest();
  const preview = restore(target, { action: "preview", file });
  restore(target, { action: "apply", file, revision: preview.revision });
  const restored = target.tables.library_entries[0];
  assert.equal(progress(target, restored, token, false, after).replayed, true);
  assert.equal(restored.watched_episodes, 7);
  assert.deepEqual(target.tables.watch_events, state.tables.watch_events);
  remove(target, restored, restored.version);
  assert.deepEqual(target.tables.watch_events, []);
});
