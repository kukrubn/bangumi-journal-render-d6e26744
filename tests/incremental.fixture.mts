import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type pg from "pg";
import { mergeShelf, type Delta } from "../src/lib/domain/shelf-sync.ts";

type RunAs = (uid: string, work: (c: pg.PoolClient) => Promise<void>) => Promise<void>;

// Only called from the disposable database in cloud-bootstrap.test.mts.
export async function checkIncremental(shelf: RunAs, alice: string, bob: string) {
  const entryId = randomUUID(),
    noteId = randomUUID();
  const make = (version: number, kind = "progress") => ({
    entryId,
    id: randomUUID(),
    at: "2025-05-07T03:00:00.000Z",
    kind,
    version,
  });
  async function call(uid: string, cursor: string | null = null, op?: object) {
    let result: Delta | undefined;
    await shelf(uid, async (c) => {
      result = (
        op
          ? await c.query("select public.apply_shelf_action($1::jsonb,$2) as d", [
              JSON.stringify(op),
              cursor,
            ])
          : await c.query("select public.read_shelf_changes($1) as d", [cursor])
      ).rows[0].d;
    });
    return result!;
  }
  const start = mergeShelf(null, await call(alice));
  const organizer = {
    series: [{ id: randomUUID(), name: "春季篇", entryIds: [entryId] }],
    reminders: { muted: [entryId], read: [], quiet: null, threshold: 4 },
  };
  const other = mergeShelf(null, await call(bob));
  await assert.rejects(call(randomUUID()), { code: "42501" });
  await shelf(alice, async (c) => {
    await c.query(
      "insert into public.library_entries(owner_id,id,title_cn,watch_status,total_episodes) values ($1,$2,'queued','planned',4)",
      [alice, entryId],
    );
  });
  const made = mergeShelf(start, await call(alice, start.cursor));
  assert.equal(made.entries.length, start.entries.length + 1);
  assert.equal((await call(bob, other.cursor)).kind, "same");
  assert.equal((await call(alice, "99999999999")).kind, "full");
  const action = make(1);
  await assert.rejects(call(bob, other.cursor, action), { code: "P0002" });
  const plus = await call(alice, made.cursor, action);
  assert(plus.kind === "delta");
  assert.equal(plus.organizer, undefined);
  assert.equal(plus.patch.entries?.length, 1);
  assert.equal(plus.patch.episodes, undefined);
  assert.equal(plus.patch.events?.[entryId][0].id, action.id);
  assert.equal(Date.parse(plus.patch.events![entryId][0].watched_at), Date.parse(action.at));
  assert.equal(plus.patch.entries[0].watch_status, "watching");
  assert.deepEqual(await call(alice, made.cursor, action), plus);
  assert.equal((await call(alice, plus.cursor, action)).kind, "same");
  await assert.rejects(call(alice, plus.cursor, { ...action, version: 2 }), { code: "PJ409" });
  const undone = await call(alice, plus.cursor, { ...make(2, "undo"), requestId: action.id });
  assert(undone.kind === "delta");
  assert.deepEqual(undone.patch.events?.[entryId], []);
  assert.equal(undone.patch.entries![0].watch_status, "planned");
  assert.equal(undone.patch.entries![0].watched_episodes, 0);
  const attempts = await Promise.allSettled([
    call(alice, undone.cursor, make(3)),
    call(alice, undone.cursor, make(3)),
  ]);
  assert.equal(attempts.filter((x) => x.status === "fulfilled").length, 1);
  assert.equal(attempts.find((x) => x.status === "rejected")?.reason.code, "PJ409");
  await assert.rejects(call(alice, undone.cursor, { ...make(4, "undo"), requestId: action.id }), {
    code: "PJ409",
  });
  const range = await call(alice, undone.cursor, {
    ...make(4, "history"),
    first: 2,
    last: 4,
    mode: "advance",
    day: "2025-05-08",
  });
  assert(range.kind === "delta");
  assert.equal(range.patch.events?.[entryId].length, 4);
  const done = await call(alice, range.cursor, { ...make(5, "complete"), rating: 9 });
  assert(done.kind === "delta");
  assert.equal(done.patch.entries![0].personal_rating, 9);
  const note = {
    ...make(1, "note"),
    noteId,
    method: "POST",
    version: null,
    body: "笔记",
    episode_number: 2,
    position_seconds: 12,
  };
  const added = await call(alice, done.cursor, note);
  assert(added.kind === "delta");
  assert.equal(added.patch.notes?.[entryId][0].version, 1);
  assert.equal(added.patch.entries, undefined);
  const edited = await call(alice, added.cursor, {
    ...note,
    id: randomUUID(),
    method: "PATCH",
    version: 1,
    body: "新笔记",
  });
  assert(edited.kind === "delta");
  assert.equal(edited.patch.notes?.[entryId][0].body, "新笔记");
  await assert.rejects(
    call(alice, edited.cursor, { ...note, id: randomUUID(), method: "DELETE", version: 1 }),
    { code: "PJ409" },
  );
  const cleared = await call(alice, edited.cursor, {
    ...note,
    id: randomUUID(),
    method: "DELETE",
    version: 2,
  });
  assert(cleared.kind === "delta");
  assert.deepEqual(cleared.patch.notes![entryId], []);
  const tag = randomUUID();
  await shelf(alice, async (c) => {
    await c.query(
      "insert into public.watch_links(entry_id,label,url) values($1,'播放','https://example.test/w')",
      [entryId],
    );
    await c.query("insert into public.personal_tags(id,name) values($1,'收藏')", [tag]);
    await c.query("insert into public.entry_tags(entry_id,tag_id) values($1,$2)", [entryId, tag]);
    await c.query(
      "insert into public.episode_schedule(entry_id,sort_no,episode_no,air_date,manually_edited,duration_seconds) select $1,n,n,date '2025-05-01'+n,true,1440 from generate_series(1,4)n",
      [entryId],
    );
    await c.query(
      "insert into public.user_settings(owner_id,minutes_per_episode,organizer) values($1,19,$2) on conflict(owner_id) do update set minutes_per_episode=19,organizer=excluded.organizer",
      [alice, organizer],
    );
  });
  const children = await call(alice, cleared.cursor);
  assert(children.kind === "delta");
  assert.equal(children.minutes, 19);
  assert.deepEqual(children.organizer, organizer);
  assert.deepEqual(mergeShelf(null, await call(bob)).organizer, other.organizer);
  assert.deepEqual(mergeShelf(null, await call(alice)).organizer, organizer);
  assert.equal(children.patch.links?.[entryId][0].label, "播放");
  assert.deepEqual(children.patch.assignments?.[entryId], [tag]);
  assert(children.patch.tags?.some((t) => t.id === tag));
  assert.equal(children.patch.episodes?.[entryId].length, 4);
  assert.equal(children.patch.episodes?.[entryId][0].duration_seconds, 1440);
  const fromDelta = mergeShelf(made, await call(alice, made.cursor));
  const fresh = mergeShelf(null, await call(alice));
  for (const k of ["links", "episodes", "assignments", "notes"] as const)
    assert.deepEqual(fromDelta.index[k][entryId], fresh.index[k][entryId]);
  await shelf(alice, async (c) => {
    await c.query("delete from public.personal_tags where id=$1", [tag]);
    await c.query("delete from public.watch_links where entry_id=$1", [entryId]);
    await c.query("delete from public.episode_schedule where entry_id=$1", [entryId]);
  });
  const childDeletes = await call(alice, children.cursor);
  assert(childDeletes.kind === "delta");
  assert.equal(childDeletes.organizer, undefined);
  assert.deepEqual(mergeShelf(fresh, childDeletes).organizer, organizer);
  assert.deepEqual(childDeletes.patch.assignments?.[entryId], []);
  assert.deepEqual(childDeletes.patch.links?.[entryId], []);
  assert.deepEqual(childDeletes.patch.episodes?.[entryId], []);
  assert(!childDeletes.patch.tags?.some((t) => t.id === tag));
  await shelf(bob, async (c) => {
    for (const t of ["shelf_actions", "shelf_changes", "shelf_heads"])
      assert.equal(
        (await c.query("select 1 from app_private." + t + " where owner_id=$1", [alice])).rowCount,
        0,
      );
  });
  await shelf(alice, async (c) => {
    await c.query("delete from public.library_entries where id=$1", [entryId]);
  });
  const deleted = await call(alice, made.cursor);
  assert(deleted.kind === "delta");
  assert.deepEqual(deleted.patch.removed, [entryId]);
  const end = mergeShelf(made, deleted);
  assert.equal(end.entries.length, start.entries.length);
  assert.equal(end.index.notes[entryId], undefined);
  assert.equal(
    end.index.watch_events?.some((x) => x.entry_id === entryId),
    false,
  );
  assert.equal((await call(bob, other.cursor)).kind, "same");
}
