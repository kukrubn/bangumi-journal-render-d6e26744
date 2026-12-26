import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type pg from "pg";
import { newBook, editBook, type BookAction, type Book } from "../src/lib/domain/reading.ts";
import { neoBook } from "../src/lib/domain/book-catalog.ts";
import { emptyExtra, parseVolume } from "../src/lib/domain/reading-extra.ts";
import { emptyTables, planRestore } from "../src/lib/domain/backup.ts";
import { emptyOrganizer } from "../src/lib/domain/organizer.ts";
import { mergeShelf, cleanAction, type Delta } from "../src/lib/domain/shelf-sync.ts";

export function legacyOrganizer() {
  const b = editBook(undefined, { ...newBook("manga"), title: "迁移前的书架", chapter: 10 }).book!;
  const book = editBook(b, {
    ...b,
    chapter: 11,
    notes: [{ id: randomUUID(), location: "第十一话", day: "2026-12-15", body: "旧笔记" }],
  }).book!;
  delete book.extra;
  return { ...emptyOrganizer(), books: [book] };
}

type RunAs = (uid: string, work: (c: pg.PoolClient) => Promise<void>) => Promise<void>;
export async function checkReadingRows(shelf: RunAs, alice: string, bob: string) {
  async function sql(uid: string, query: string, values: unknown[] = []) {
    let data: any;
    await shelf(uid, async (c) => {
      data = (await c.query(query, values)).rows[0]?.data;
    });
    return data;
  }
  const write = (a: BookAction, uid = alice) =>
    sql(uid, "select public.write_reading_action($1) as data", [
      JSON.stringify(cleanAction(a.noteChange ? { ...a, book: null } : a)),
    ]);
  const read = (cursor: string | null = null, uid = alice): Promise<Delta> =>
    sql(uid, "select public.read_shelf_changes($1) as data", [cursor]);
  const backup = () => sql(alice, "select public.backup_snapshot() as data");
  const restore = (changes: object, revision: string) =>
    sql(alice, "select public.restore_backup($1,$2) as data", [JSON.stringify(changes), revision]);
  const base = mergeShelf(null, await read());
  // Public NeoDB search result, including the non-numeric source ID, missing
  // category tags and a cover stored under /m/item/bangumi/ rather than /m/book/.
  const raw = {
    uuid: "31VMWPxMud2vQfpVcDZq72",
    category: "book",
    display_title: "妹妹人生",
    title: "妹妹人生",
    orig_title: "いもーとらいふ",
    author: ["入間人間"],
    tags: [],
    cover_image_url:
      "https://neodb.social/m/item/bangumi/2025/11/24/d87cda1a-1a0d-4280-9c4f-918495759df0.jpg",
  };
  const hit = neoBook(raw, "novel");
  assert(hit);
  const imported = editBook(undefined, { ...newBook("novel"), ...hit.seed });
  assert.equal(imported.book?.title, raw.title);
  assert.equal(imported.book?.original, raw.orig_title);
  assert.equal(imported.book?.author, raw.author[0]);
  assert.equal(imported.book?.cover, raw.cover_image_url);
  assert.equal(imported.book?.url, "https://neodb.social/book/" + raw.uuid);
  assert.equal(imported.book?.bangumiId, null);

  // A pre-migration server writing a whole shelf to settings after the split
  // violates this specific constraint. Replaying the same action through the
  // current RPC must preserve all metadata, settings and the request receipt.
  await assert.rejects(
    sql(alice, "update public.user_settings set organizer=$1 where owner_id=auth.uid()", [
      { ...base.organizer, books: [imported.book] },
    ]),
    { code: "23514", constraint: "books_stored_separately" },
  );
  assert.equal((await read(base.cursor)).kind, "same");
  await write(imported);
  const synced = mergeShelf(base, await read(base.cursor));
  assert.deepEqual(synced.organizer, { ...base.organizer, books: [imported.book] });
  assert.equal(synced.settingsVersion, base.settingsVersion);
  await write(imported);
  assert.equal((await read(synced.cursor)).kind, "same");
  assert.deepEqual(mergeShelf(null, await read()).organizer, synced.organizer);
  await write(editBook(imported.book!, null));

  const vol = parseVolume({
    id: randomUUID(),
    label: "4.5",
    kind: "extra",
    status: "reading",
    owned: true,
    page: 33,
    pages: 199,
    rating: 9,
    date: "2026-12-15",
    review: "番外",
  });
  const add = editBook(undefined, {
    ...newBook("novel"),
    title: "番外书架",
    chapter: 70,
    extra: { ...emptyExtra(), volumes: [vol] },
  });
  const other = editBook(undefined, { ...newBook("manga"), title: "另一本" });
  await write(add);
  await write(other);
  const full = mergeShelf(null, await read()),
    original = add.book!;
  assert.deepEqual(full.organizer?.series, base.organizer?.series);
  assert.deepEqual(
    full.organizer?.books?.find((b) => b.id === original.id),
    original,
  );
  assert.equal(await sql(bob, "select public.reading_book($1) as data", [original.id]), null);
  assert.equal(
    await sql(
      bob,
      "select count(*)::int as data from app_private.reading_volumes where book_id=$1",
      [original.id],
    ),
    0,
  );
  await assert.rejects(write(add, randomUUID()), { code: "42501" });
  const note = (name: string) => ({
    id: randomUUID(),
    body: name,
    day: "2026-11-20",
    location: "第70章",
  });
  const a = note("甲"),
    b = note("乙");
  const first = editBook(original, { ...original, notes: [a] });
  const second = editBook(original, { ...original, notes: [b] });
  assert(first.noteChange && second.noteChange);
  await Promise.all([write(first), write(second)]);
  const delta = await read(full.cursor);
  assert(delta.kind === "delta" && delta.patch.books);
  assert.deepEqual(Object.keys(delta.patch.books), [original.id]);
  assert.equal(delta.organizer, undefined);
  const up = mergeShelf(full, delta);
  const saved = up.organizer!.books!.find((v) => v.id === original.id)!;
  assert.deepEqual(saved.notes.map((n) => n.body).sort(), ["甲", "乙"].sort());
  assert.equal(up.organizer!.books!.length, 2);
  // A local follow-up sent from either isolated draft must not lose the
  // note written by the other client.
  for (const draft of [first.book!, second.book!]) {
    await assert.rejects(write(editBook(draft, { ...draft, chapter: 80 })), { code: "PJ409" });
  }
  await write(first);
  assert.equal((await read(up.cursor)).kind, "same");
  const edit = (body: string) =>
    editBook(saved, {
      ...saved,
      notes: saved.notes.map((n) => (n.id === a.id ? { ...n, body } : n)),
    });
  await write(edit("甲修订"));
  await assert.rejects(write(edit("过期修改")), { code: "PJ409" });
  await assert.rejects(write(editBook(original, { ...original, chapter: 99 })), { code: "PJ409" });
  const changed = mergeShelf(up, await read(up.cursor));
  const current = changed.organizer!.books!.find((b) => b.id === saved.id)!;
  const advance = editBook(current, { ...current, chapter: 79, minutes: 32, words: 500 });
  await write(advance);
  const snap = await backup();
  const doc = { schemaVersion: 2, exportedAt: new Date().toISOString(), tables: snap.tables };
  const roundtrip = planRestore(doc, emptyTables());
  assert.deepEqual(roundtrip.preview.invalid, []);
  const revived = roundtrip.changes.user_settings[0].organizer as { books: Book[] };
  assert.deepEqual(
    revived.books.find((b) => b.id === original.id),
    advance.book,
  );
  await write(editBook(advance.book!, null));
  const removed = await read(changed.cursor);
  assert(removed.kind === "delta" && removed.patch.books?.[original.id] === null);
  await write(add);
  assert.equal(await sql(alice, "select public.reading_book($1) as data", [original.id]), null);
  const changes = { ...emptyTables(), user_settings: roundtrip.changes.user_settings };
  await assert.rejects(restore(changes, snap.revision), { code: "40001" });
  await restore(changes, (await backup()).revision);
  assert.deepEqual(
    await sql(alice, "select public.reading_book($1) as data", [original.id]),
    advance.book,
  );
  assert.equal(
    await sql(alice, "select organizer?'books' as data from public.user_settings"),
    false,
  );
}
