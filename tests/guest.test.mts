import assert from "node:assert/strict";
import test from "node:test";
import { AppError } from "../src/lib/domain/library.ts";
import { emptyGuest } from "../src/lib/guest/store.ts";
import { edit, manual, progress, readShelf, remove } from "../src/lib/guest/shelf.ts";
import { journal } from "../src/lib/guest/journal.ts";
import { restore } from "../src/lib/guest/backup.ts";
import { guestRequest } from "../src/lib/guest/transport.ts";

const conflict = (e: unknown) => e instanceof AppError && e.status === 409;
const id = crypto.randomUUID(),
  token = crypto.randomUUID();
function shelf() {
  const state = emptyGuest();
  manual(state, {
    id,
    values: { title_cn: "本机测试", total_episodes: 2, watch_status: "planned" },
  });
  return { state, entry: state.tables.library_entries[0] };
}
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
    schemaVersion: 1,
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
