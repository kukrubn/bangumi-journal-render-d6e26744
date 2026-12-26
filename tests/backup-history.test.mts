import assert from "node:assert/strict";
import test from "node:test";
import { emptyTables } from "../src/lib/domain/backup.ts";
import {
  addVersion,
  changeInterval,
  dueAt,
  emptyHistory,
  historyLimit,
  inspectBackup,
} from "../src/lib/domain/backup-history.ts";

const at = Date.parse("2026-01-17T12:10:00Z");
const day = 86_400_000;
const file = new Blob(["{}"]);
const sample = (n: number) => ({
  id: "id-" + n,
  file,
  anime: 1,
  books: 0,
  saved: at + n * day,
  manual: false,
});

test("automatic backups are opt-in, due on first enable, then every 24 hours or 7 days", () => {
  const fresh = emptyHistory();
  assert.equal(dueAt(fresh), null);
  const manual = addVersion(fresh, { ...sample(0), manual: true });
  assert.equal(dueAt(manual), null);
  const daily = changeInterval(manual, "daily", at + 100);
  assert.equal(dueAt(daily), at + 100);
  const saved = addVersion(daily, sample(1));
  assert.equal(dueAt(saved), at + 2 * day);
  const weekly = changeInterval(saved, "weekly", at + 2 * day);
  assert.equal(dueAt(weekly), at + 8 * day);
  assert.equal(dueAt(addVersion(weekly, sample(19))), at + 26 * day);
  const off = changeInterval(saved, "off", at + 2 * day);
  assert.equal(dueAt(off), null);
  assert.equal(off.versions.length, 2);
});

test("versions rotate newest-first, retry cooldown survives a failed attempt", () => {
  let h = changeInterval(emptyHistory(), "daily", at);
  for (let i = 0; i < 11; i++) h = addVersion(h, sample(i));
  assert.equal(h.versions.length, historyLimit);
  assert.deepEqual(
    h.versions.map((v) => v.id),
    [10, 9, 8, 7, 6, 5, 4].map((n) => "id-" + n),
  );
  const failure = { at: at + 12 * day, reason: "offline" };
  const failed = { ...h, failure };
  assert.equal(dueAt(failed), failure.at + 15 * 60_000);
  const recovered = addVersion(failed, sample(13));
  assert.equal(recovered.failure, undefined);
  assert.equal(recovered.versions.length, 7);
  assert.equal(dueAt(recovered), at + 14 * day);
});

test("snapshot validation rejects partial or foreign exports and never accepts an error document", async () => {
  const tables = emptyTables();
  const backup = (tables: unknown) =>
    new Blob([
      JSON.stringify({ schemaVersion: 2, exportedAt: new Date(at).toISOString(), tables }),
    ]);
  assert.deepEqual(await inspectBackup(backup(tables)), { anime: 0, books: 0 });
  for (const bad of [
    file,
    new Blob(["<html>error</html>"]),
    backup({}),
    backup({ ...tables, watch_events: undefined }),
    backup({ ...tables, notes: [{}] }),
  ])
    await assert.rejects(inspectBackup(bad), { status: 422 });
  const stamp = new Date(at).toISOString();
  tables.user_settings.push({
    owner_id: "A",
    created_at: stamp,
    updated_at: stamp,
    version: 1,
    theme: "system",
    minutes_per_episode: 24,
    organizer: null,
  });
  assert.deepEqual(await inspectBackup(backup(tables), "A"), { anime: 0, books: 0 });
  await assert.rejects(inspectBackup(backup(tables), "B"), { status: 422 });
  await assert.rejects(inspectBackup(backup(tables)), { status: 422 });
});
