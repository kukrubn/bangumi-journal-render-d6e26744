import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { cleanManual, type Entry } from "../src/lib/domain/library.ts";
import { emptyFacets, filterEntries } from "../src/lib/domain/filters.ts";
import {
  cleanAction,
  cursorNumber,
  finished,
  mergeShelf,
  patchIds,
  predict,
  projectShelf,
  type Action,
  type Shelf,
} from "../src/lib/domain/shelf-sync.ts";
import { readFile } from "node:fs/promises";

const id = randomUUID(),
  owner = randomUUID();
const at = "2025-01-01T09:05:00.000Z";
function make(patch: Partial<Entry> = {}): Entry {
  return {
    ...cleanManual({ title_cn: "雪山", watch_status: "planned", total_episodes: 12 }),
    owner_id: owner,
    id,
    bangumi_id: null,
    version: 1,
    metadata_fetched_at: null,
    schedule_fetched_at: null,
    calendar_seen_on: null,
    last_watched_at: null,
    locked_fields: [],
    created_at: "2025-01-01T17:04:30+08:00",
    updated_at: at,
    ...patch,
  };
}
function shelf(): Shelf {
  return {
    cursor: "5",
    minutes: 24,
    settingsVersion: null,
    entries: [make(), make({ id: randomUUID(), title_cn: "夏夜" })],
    index: {
      notes: {},
      links: {},
      tags: [],
      assignments: {},
      episodes: { [id]: [{ sort_no: 1, episode_no: 1, air_date: "2020-01-01" }] },
      watch_events: [],
    },
  };
}
const baseAction = () => ({ id: randomUUID(), entryId: id, at });
const progress = (version = 1): Action => ({ ...baseAction(), kind: "progress", version });
const note = (noteId = randomUUID()): Action => ({
  ...baseAction(),
  kind: "note",
  method: "POST",
  noteId,
  version: null,
  body: "书签",
  episode_number: 1,
  position_seconds: 10,
});
test("同步请求清洗游标、时间和版本，忽略所有传入的账号与撤销快照", () => {
  for (const value of ["00", "-1", 0, "1e3", "1.1", "9007199254740992"])
    assert.throws(() => cursorNumber(value));
  assert.equal(cursorNumber(null), null);
  assert.equal(cursorNumber("0"), 0);
  assert.equal(cursorNumber("1234"), 1234);
  const p = progress();
  assert.deepEqual(cleanAction({ ...p, owner_id: randomUUID(), before: { version: 6 } }), p);
  const undo = { ...baseAction(), kind: "undo", version: 2, requestId: randomUUID() };
  assert.deepEqual(cleanAction({ ...undo, before: make() }), undo);
  assert.throws(() => cleanAction({ ...p, at: "invalid" }));
  assert.throws(() => cleanAction({ ...p, at: "2028-01-01" }, Date.parse(at)));
  assert.throws(() => cleanAction({ ...p, version: 0 }));
  assert.throws(() => cleanAction({ ...p, kind: "complete", rating: 11 }));
  assert.throws(() => cleanAction({ ...note(), body: "", episode_number: null }));
  assert.throws(() => cleanAction({ ...note(), method: "DELETE", version: null }));
});
test("离线连续 +1、撤销和最后一集打分不修改已确认的底稿", () => {
  const canonical = shelf(),
    before = structuredClone(canonical);
  const first = progress();
  const one = predict(canonical, first);
  assert.equal(one.entry.watch_status, "watching");
  assert.equal(one.entry.watched_episodes, 1);
  const two = predict(one.shelf, progress(2));
  assert.throws(() => predict(two.shelf, progress(2)));
  assert.throws(() =>
    predict(two.shelf, {
      ...baseAction(),
      kind: "undo",
      requestId: first.id,
      before: make(),
      version: 2,
    }),
  );
  const undo = predict(one.shelf, {
    ...baseAction(),
    kind: "undo",
    requestId: first.id,
    before: { watch_status: "planned", watched_episodes: 0, last_watched_at: null },
    version: 2,
  });
  assert.equal(undo.entry.version, 3);
  assert.equal(undo.entry.watch_status, "planned");
  assert.equal(undo.shelf.index.watch_events?.length, 0);
  assert.deepEqual(canonical, before);
  canonical.entries[0] = make({ total_episodes: 1 });
  const last = predict(canonical, first);
  assert(finished(last.entry));
  assert.throws(() => predict(last.shelf, progress(2)));
  const rating = predict(last.shelf, { ...baseAction(), kind: "complete", rating: 10, version: 2 });
  assert.equal(rating.entry.watch_status, "completed");
  assert.equal(rating.entry.personal_rating, 10);
});
test("本机 UTC 与数据库时区可以混排，记录后最近观看仍在首位", () => {
  const base = shelf();
  const next = predict(base, progress()).shelf;
  assert.equal(
    filterEntries(next.entries, next.index, "2025-01-01", "all", emptyFacets, "", "recent")[0].id,
    id,
  );
});
test("多步补录和笔记编辑重放，冲突只阻止依赖该记录的操作", () => {
  const data = shelf();
  const advance: Action = {
    ...baseAction(),
    kind: "history",
    mode: "advance",
    first: 1,
    last: 4,
    eventId: null,
    day: "2024-01-01",
    version: 1,
  };
  const added = predict(data, advance);
  assert.equal(added.affected, 4);
  assert.equal(added.entry.watched_episodes, 4);
  const repeated = predict(added.shelf, { ...advance, id: randomUUID(), version: 2, mode: "history" });
  assert.equal(repeated.affected, 0);
  assert.equal(repeated.entry.version, 2);
  const record = note();
  if (record.kind !== "note") throw Error();
  const edit: Action = { ...record, id: randomUUID(), body: "新笔记", method: "PATCH", version: 1 };
  const view = projectShelf(data, [
    { action: advance, failure: "已有更新" },
    { action: progress(2) },
    { action: record },
    { action: edit },
  ]);
  assert.equal(view.entries[0].watched_episodes, 0);
  assert.equal(view.index.notes[id][0].body, "新笔记");
  assert.equal(view.index.notes[id][0].version, 2);
  assert.equal(data.index.notes[id], undefined);
  assert.throws(() => predict(view, edit));
});
test("增量替换变化的分区，保留未变的章节引用并处理清空、删除和整份恢复", () => {
  const start = shelf();
  assert.equal(mergeShelf(start, { kind: "same", cursor: "5" }), start);
  const saved = predict(start, note()).shelf;
  const patch = { entries: [make({ watched_episodes: 3 })], notes: { [id]: [] }, events: { [id]: [] } };
  const delta = { kind: "delta" as const, cursor: "7", minutes: 20, settingsVersion: 2, patch };
  assert.deepEqual([...patchIds(patch)], [id]);
  const changed = mergeShelf(saved, delta);
  assert.equal(changed.index.notes[id], undefined);
  assert.equal(changed.index.episodes, start.index.episodes);
  assert.equal(changed.entries[1], start.entries[1]);
  assert.equal(changed.entries[0].watched_episodes, 3);
  const removed = mergeShelf(changed, { ...delta, cursor: "8", patch: { removed: [id] } });
  assert.equal(removed.entries.length, 1);
  assert.equal(removed.index.episodes[id], undefined);
  assert.deepEqual(mergeShelf(removed, { kind: "full", ...start }), start);
  assert.throws(() => mergeShelf(null, delta));
});
test("PWA 离线页面版本与应用发布版本一致", async () => {
  const files = await Promise.all(
    ["../package.json", "../public/version.json", "../public/sw.js"].map((p) =>
      readFile(new URL(p, import.meta.url), "utf8"),
    ),
  );
  const version = JSON.parse(files[0]).version;
  assert.equal(JSON.parse(files[1]).version, version);
  assert(files[2].includes('const version = "' + version + '"'));
});
