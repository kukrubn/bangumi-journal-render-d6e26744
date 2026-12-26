import test from "node:test";
import assert from "node:assert/strict";
import { unzipSync, strFromU8 } from "fflate";
import { cleanManual } from "../src/lib/domain/library.ts";
import { emptyOrganizer } from "../src/lib/domain/organizer.ts";
import {
  backupTables,
  backupVersion,
  emptyTables,
  planRestore,
  type BackupFile,
  type Tables,
} from "../src/lib/domain/backup.ts";
import { csvCell, fullCsvZip, libraryCsv } from "../src/lib/domain/backup-csv.ts";

const uid = (n: number) => "fc800023-64b8-4244-939a-" + String(n).padStart(12, "0");
const now = "2026-11-27T13:45:01.123450+00:00";
const stamps = { version: 3, created_at: now, updated_at: now };
function data(): Tables {
  const t = emptyTables(),
    entry_id = uid(1);
  t.user_settings.push({ ...stamps, minutes_per_episode: 28, theme: "dark" });
  t.library_entries.push({
    ...cleanManual({
      title_cn: " A,\n番 ",
      watch_status: "watching",
      watched_episodes: 6,
      total_episodes: 12,
    }),
    ...stamps,
    id: entry_id,
    bangumi_id: 25,
    average_duration_seconds: 1320,
    locked_fields: ["title_cn"],
    last_watched_at: now,
    metadata_fetched_at: null,
    calendar_seen_on: null,
    schedule_fetched_at: null,
  });
  t.personal_tags.push({ ...stamps, id: uid(2), name: "Rewatch" });
  t.notes.push({
    ...stamps,
    id: uid(3),
    entry_id,
    body: '"屋顶"\r\n相逢',
    episode_number: 6,
    position_seconds: 860,
  });
  t.watch_links.push({
    ...stamps,
    id: uid(4),
    entry_id,
    label: "B站",
    url: "https://example.org/6",
  });
  t.episode_schedule.push({
    ...stamps,
    id: uid(5),
    entry_id,
    bangumi_episode_id: 258,
    sort_no: 26,
    episode_no: 1.5,
    air_date: null,
    title: null,
    manually_edited: true,
    duration_seconds: 1495,
  });
  t.watch_events.push({ id: uid(6), entry_id, episode_number: 6, watched_at: now });
  t.entry_tags.push({ entry_id, tag_id: uid(2) });
  return t;
}
function file(t: Tables): BackupFile {
  return { schemaVersion: 2, exportedAt: now, tables: t };
}
test("备份往返包括手动章节、资料锁、时长、观看记录和书签", () => {
  const t = data(),
    saved = JSON.parse(JSON.stringify(file(t)));
  const add = planRestore(saved, emptyTables());
  assert.equal(add.preview.added, 8);
  assert.equal(add.preview.invalid.length, 0);
  assert.deepEqual(add.changes, t);
  assert.equal(planRestore(saved, t).preview.unchanged, 8);
});
test("系列、静音和已读记录随 Bangumi 条目重映射，旧备份不清空设置", () => {
  const source = data();
  const organizer = emptyOrganizer();
  organizer.series.push({ id: uid(8), name: "续作", entryIds: [uid(1), uid(9)] });
  organizer.reminders.muted.push(uid(1).toUpperCase());
  organizer.reminders.read.push(uid(1).toUpperCase() + ":release:2026-04-01");
  source.user_settings[0].organizer = organizer;
  const same = planRestore(file(source), source);
  assert.deepEqual(same.preview.invalid, []);
  assert.deepEqual(same.preview.conflicts, [], "deleted series members must not cause a conflict");
  const local = emptyTables();
  local.library_entries.push({ ...source.library_entries[0], id: uid(20) });
  const { changes, preview } = planRestore(file(source), local);
  assert.deepEqual(preview.invalid, []);
  assert.deepEqual(changes.user_settings[0].organizer, {
    series: [{ id: uid(8), name: "续作", entryIds: [uid(20)] }],
    reminders: { ...organizer.reminders, muted: [uid(20)], read: [uid(20) + ":release:2026-04-01"] },
  });
  local.user_settings = changes.user_settings;
  const older = data();
  older.user_settings[0].minutes_per_episode = 25;
  const restored = planRestore(file(older), local, new Set(["user_settings:settings"]));
  assert.deepEqual(restored.changes.user_settings[0].organizer, local.user_settings[0].organizer);
  organizer.series[0].entryIds.push(uid(1));
  assert.equal(planRestore(file(source), local).preview.invalid.length, 1);
});
test("按来源与标签名映射父 UUID，子表重建且重放不产生副本", () => {
  const t = data(),
    local = structuredClone(t);
  const entry = local.library_entries[0],
    tag = local.personal_tags[0];
  entry.id = uid(11);
  tag.id = uid(12);
  tag.name = "rewatch";
  for (const table of ["entry_tags", "notes", "watch_links", "episode_schedule", "watch_events"] as const)
    local[table][0].entry_id = entry.id;
  local.entry_tags[0].tag_id = tag.id;
  local.episode_schedule[0].id = uid(15);
  local.notes = [];
  local.watch_links = [];
  const first = planRestore(file(t), local);
  assert.equal(first.preview.invalid.length, 0);
  assert.equal(first.preview.added, 2);
  assert.equal(first.preview.conflicts.length, 1);
  assert.equal(first.changes.notes[0].entry_id, entry.id);
  const merged = { ...local, notes: first.changes.notes, watch_links: first.changes.watch_links };
  assert.equal(planRestore(file(t), merged).preview.added, 0);
});
test("默认保留本地，逐条覆盖，比较忽略版本/创建时间和同一时刻的时区差异", () => {
  const t = data(),
    local = structuredClone(t);
  local.notes[0].body = "新观感";
  local.library_entries[0].watched_episodes = 7;
  local.library_entries[0].last_watched_at = "2026-11-27T21:45:01.123450+08:00";
  local.notes[0].version = 10;
  const { preview, changes } = planRestore(file(t), local);
  assert.equal(preview.conflicts.length, 2);
  assert.deepEqual(changes, emptyTables());
  assert.deepEqual(preview.conflicts[0].fields, ["watched_episodes"]);
  const next = planRestore(file(t), local, new Set(["notes:" + uid(3)]));
  assert.equal(next.changes.notes[0].body, t.notes[0].body);
  assert.deepEqual(next.changes.library_entries, []);
});
test("来源冲突、重复标识、孤儿和子记录换父条目均报告行号", () => {
  const t = data(),
    local = structuredClone(t);
  local.library_entries[0].bangumi_id = 99;
  assert.match(planRestore(file(t), local).preview.invalid.join(" "), /番剧 第 1 行.*Bangumi ID/);
  const orphan = data();
  orphan.watch_links[0].entry_id = uid(80);
  assert.match(
    planRestore(file(orphan), emptyTables()).preview.invalid.join(" "),
    /播放链接 第 1 行.*引用缺失/,
  );
  const duplicate = data();
  duplicate.notes.push({ ...duplicate.notes[0] });
  assert.match(
    planRestore(file(duplicate), emptyTables()).preview.invalid.join(" "),
    /笔记与书签 第 2 行/,
  );
  const reparent = data();
  reparent.notes[0].entry_id = uid(90);
  assert.match(planRestore(file(t), reparent).preview.invalid.join(" "), /另一部番/);
});
test("选择文件时标版本与字段均校验，owner_id 由当前会话赋予", () => {
  const t = data();
  t.notes[0].owner_id = uid(99);
  t.watch_links[0].url = "javascript:alert(1)";
  const { preview, changes } = planRestore(file(t), emptyTables());
  assert.equal(preview.invalid.length, 1);
  assert.ok(!("owner_id" in changes.notes[0]));
  assert.throws(() => planRestore({ ...file(t), schemaVersion: 3 }, emptyTables()));
  assert.throws(() => planRestore({ ...file(t), tables: {} }, emptyTables()));
});
test("两个同名手动番保存为不同记录", () => {
  const t = data();
  t.library_entries[0].bangumi_id = null;
  t.library_entries.push({ ...t.library_entries[0], id: uid(7) });
  assert.equal(planRestore(file(t), emptyTables()).changes.library_entries.length, 2);
});
test("CSV 防公式、保留内嵌引号换行，完整包逐表带 BOM", () => {
  assert.equal(csvCell(' =HYPERLINK("x")'), '"\' =HYPERLINK(""x"")"');
  assert.equal(csvCell("line1\r\nline2"), '"line1\r\nline2"');
  const t = data(),
    zip = unzipSync(fullCsvZip(t));
  assert.equal(Object.keys(zip).length, backupTables.length);
  for (const table of backupTables)
    assert.deepEqual(Array.from(zip[table + ".csv"].slice(0, 3)), [239, 187, 191]);
  assert.match(strFromU8(zip["notes.csv"]), /860/);
  assert.match(strFromU8(zip["watch_events.csv"]), /watched_at/);
  assert.match(libraryCsv(t), /Rewatch/);
});

test("v1 restores aggregate progress without history and preserves collected durations", () => {
  const local = data();
  const { watch_events, ...tables } = structuredClone(local);
  assert.equal(watch_events.length, 1);
  delete tables.library_entries[0].average_duration_seconds;
  delete tables.episode_schedule[0].duration_seconds;
  const legacy = { schemaVersion: 1, exportedAt: now, tables };
  const initial = planRestore(legacy, emptyTables());
  assert.deepEqual(initial.preview.invalid, []);
  assert.deepEqual(initial.changes.watch_events, []);
  assert.equal(initial.changes.library_entries[0].watched_episodes, 6);
  assert.equal(initial.changes.library_entries[0].average_duration_seconds, null);
  assert.equal(initial.changes.episode_schedule[0].duration_seconds, null);

  local.library_entries[0].locked_fields = ["average_duration_seconds", "title_cn"];
  assert.deepEqual(planRestore(legacy, local).preview, {
    added: 0, unchanged: 7, conflicts: [], invalid: [],
  });
  tables.episode_schedule[0].title = "Earlier title";
  tables.library_entries[0].watched_episodes = 5;
  const apply = planRestore(legacy, local, new Set(["library_entries:" + uid(1), "episode_schedule:" + uid(5)]));
  assert.deepEqual(apply.preview.invalid, []);
  assert.equal(apply.changes.library_entries[0].average_duration_seconds, 1320);
  assert.deepEqual(new Set(apply.changes.library_entries[0].locked_fields as string[]),
    new Set(["average_duration_seconds", "title_cn"]));
  assert.equal(apply.changes.episode_schedule[0].duration_seconds, 1495);
  assert.deepEqual(apply.changes.watch_events, []);
  assert.throws(() => planRestore({ ...legacy, schemaVersion: 2 }, local), /watch_events/);
});

test("a database awaiting migration exports legacy records and cannot silently lose imported events", () => {
  const upgraded = data();
  const oldStore = structuredClone(upgraded);
  Reflect.deleteProperty(oldStore, "watch_events");
  Reflect.deleteProperty(oldStore.library_entries[0], "average_duration_seconds");
  Reflect.deleteProperty(oldStore.episode_schedule[0], "duration_seconds");
  assert.equal(backupVersion(oldStore), 1);
  assert.equal(backupVersion(upgraded), 2);
  assert.equal(Object.keys(unzipSync(fullCsvZip(oldStore))).length, 7);
  assert.throws(() => planRestore(file(upgraded), oldStore), /目标数据库尚未更新/);
  assert.deepEqual(planRestore({ schemaVersion: 1, exportedAt: now, tables: oldStore }, oldStore).preview, {
    added: 0, unchanged: 7, conflicts: [], invalid: [],
  });
  const partialMigration = structuredClone(oldStore);
  partialMigration.episode_schedule[0].duration_seconds = 1100;
  assert.throws(() => planRestore({ schemaVersion: 1, exportedAt: now, tables: partialMigration }, oldStore),
    /目标数据库尚未更新/);
});
