import assert from "node:assert/strict";
import test from "node:test";
import { cleanManual, type Entry } from "../src/lib/domain/library.ts";
import type { Episode, JournalIndex } from "../src/lib/domain/journal.ts";
import { drawPick, pickLists, watchBoard, watchPlan } from "../src/lib/domain/today.ts";
import {
  defaultReminders,
  inQuietHours,
  markRead,
  parseReminders,
  reminders,
} from "../src/lib/domain/notifications.ts";

const today = "2026-12-26";
const entry = (n: number, patch: Partial<Entry> = {}): Entry => ({
  ...cleanManual({ title_cn: "番剧" + n, watch_status: "watching", total_episodes: 12 }),
  owner_id: "owner",
  id: "60000000-0000-0000-0000-" + String(n).padStart(12, "0"),
  bangumi_id: n,
  version: 1,
  metadata_fetched_at: null,
  schedule_fetched_at: null,
  calendar_seen_on: null,
  last_watched_at: null,
  locked_fields: [],
  created_at: "2026-11-02T09:00:00Z",
  updated_at: "2026-11-02T09:00:00Z",
  ...patch,
});
const ep = (n: number, day: string, seconds?: number): Episode => ({
  episode_no: n,
  sort_no: n,
  air_date: day,
  duration_seconds: seconds ?? null,
});
const journal = (episodes: JournalIndex["episodes"] = {}): JournalIndex => ({
  episodes,
  notes: {},
  tags: [],
  assignments: {},
  links: {},
});

test("Today includes every update even after a +1 and excludes caught-up or paused titles from random and time plans", () => {
  const list = Array.from({ length: 7 }, (_, i) => entry(i));
  list[2].watch_status = "on_hold";
  list[3].watched_episodes = 1;
  list[4].watch_status = "planned";
  const index = journal(
    Object.fromEntries(list.map((e) => [e.id, [ep(1, today), ep(2, "2027-01-02")]])),
  );
  const { highlights, updates, ready } = pickLists(watchBoard(list, index, today));
  assert.equal(highlights.length, 3);
  assert.equal(updates.length, 6);
  assert.equal(ready.length, 5);
  assert(!ready.some((p) => [list[2], list[3]].includes(p.entry)));
  assert.notEqual(drawPick(ready, ready[0].entry.id)?.entry.id, ready[0].entry.id);
  assert.equal(drawPick([]), null);
  assert.equal(watchPlan(ready, index, today, 60).length, 2);
});

test("Random draw includes undated manual titles without inventing an aired episode count", () => {
  const manual = entry(1, { watch_status: "planned", bangumi_id: null });
  const future = entry(2, { airing_override: "upcoming" });
  const { ready } = pickLists(watchBoard([manual, future], journal(), today));
  assert.equal(ready.length, 1);
  assert.equal(drawPick(ready)?.entry, manual);
  assert.equal(ready[0].debt, null);
  assert.equal(ready[0].reason, "放送进度待确认");
});

test("Resume ranks recent progress first and catch-up ranks remaining episodes first", () => {
  const old = entry(1, {
    watched_episodes: 2,
    last_watched_at: "2026-06-01T12:00:00Z",
    airing_override: "finished",
  });
  const fresh = entry(2, {
    watched_episodes: 9,
    last_watched_at: "2026-12-25T12:00:00Z",
    airing_override: "finished",
  });
  const later = entry(3, { premiere_date: "2027-01-01", watch_status: "planned" });
  const { resume, backlog, ready } = pickLists(watchBoard([old, fresh, later], journal(), today));
  assert.deepEqual(
    resume.map((p) => p.entry),
    [fresh, old],
  );
  assert.deepEqual(
    backlog.map((p) => p.entry),
    [old, fresh],
  );
  assert.equal(ready.length, 2);
});

test("Time plans use actual then series-average then configured runtime without crossing future chapters or budget", () => {
  const a = entry(1, { average_duration_seconds: 1800 });
  const b = entry(2, { total_episodes: 3, airing_override: "finished" });
  const index = journal({ [a.id]: [ep(1, today, 1200), ep(2, today), ep(3, "2027-01-01")] });
  const { ready } = pickLists(watchBoard([a, b], index, today));
  const run = (n: number) => watchPlan(ready, index, today, n, 10);
  assert.deepEqual(
    run(60).map((p) => [p.count, p.seconds, p.approximate]),
    [
      [2, 3000, true],
      [1, 600, true],
    ],
  );
  assert.equal(run(20)[0].approximate, false);
  assert.equal(run(19)[0].entry.id, b.id);
  assert.equal(run(500)[0].count, 2);
  for (const n of [0, 1.5, -5, 9, NaN, Infinity, 1441]) assert.deepEqual(run(n), []);
});

test("The inbox distinguishes premieres, releases, finales, backlog and 30-day inactivity in Shanghai", () => {
  const a = entry(1, { watch_status: "planned" });
  const b = entry(2);
  const c = entry(3, { total_episodes: 2 });
  const d = entry(4, {
    watched_episodes: 1,
    last_watched_at: "2026-11-26T15:59:59Z",
    airing_override: "finished",
  });
  const index = journal({
    [a.id]: [ep(1, today)],
    [b.id]: [ep(1, "2026-12-19"), ep(2, today)],
    [c.id]: [ep(1, "2026-12-19"), ep(2, today)],
  });
  const board = watchBoard([a, b, c, d], index, today);
  const prefs = defaultReminders();
  const all = reminders(board, index, today, prefs);
  assert.deepEqual(all.map((r) => r.kind).sort(), [
    "backlog",
    "finished",
    "idle",
    "premiere",
    "release",
  ]);
  const read = parseReminders(
    markRead(
      prefs,
      all.map((r) => r.id),
    ),
  );
  assert(reminders(board, index, today, read).every((r) => r.read));
  assert.equal(reminders(board, index, today, { ...read, muted: [d.id] }).length, 3);
  assert.equal(reminders(board, index, today, { ...read, threshold: 12 }).length, 4);
  const updated = journal({ [b.id]: [...index.episodes[b.id], ep(3, "2027-01-02")] });
  assert.equal(
    reminders(watchBoard([b], updated, "2027-01-02"), updated, "2027-01-02", read)[0].read,
    false,
  );
});

test("Forecast reminders remain labelled and dated episodes supersede them", () => {
  const show = entry(5, {
    premiere_date: "2026-11-28",
    air_weekday: 6,
    release_pattern: "weekly",
    airing_override: "airing",
  });
  const get = (index: JournalIndex) =>
    reminders(watchBoard([show], index, today), index, today, defaultReminders());
  assert.deepEqual(
    get(journal()).map((r) => r.text),
    ["预计今天更新", "预计攒了 5 集，可以补番了"],
  );
  assert.deepEqual(get(journal({ [show.id]: [ep(1, "2026-12-19"), ep(2, "2027-01-02")] })), []);
});

test("Quiet times support midnight, inclusive start and exclusive end. Invalid settings are rejected", () => {
  const quiet = { start: "22:00", end: "08:00" };
  const check = (time: string) => inQuietHours(quiet, new Date("2026-12-25T" + time + ":00+08:00"));
  assert.equal(check("21:59"), false);
  assert.equal(check("22:00"), true);
  assert.equal(check("00:05"), true);
  assert.equal(check("08:00"), false);
  assert(inQuietHours({ start: "09:00", end: "12:00" }, new Date("2026-12-25T02:00:00Z")));
  const p = defaultReminders();
  assert.deepEqual(parseReminders({ ...p, quiet }), { ...p, quiet });
  const id = entry(1).id;
  for (const patch of [
    { threshold: 0 },
    { threshold: "6" },
    { threshold: 101 },
    { muted: [id, id] },
    { muted: ["bad"] },
    { read: [id + ":release:2026-02-31"] },
    { read: [id + ":bogus:1"] },
    { quiet: { start: "24:00", end: "08:00" } },
    { quiet: { start: "08:00", end: "08:00" } },
    { unknown: true },
  ])
    assert.throws(() => parseReminders({ ...p, ...patch }));
});
