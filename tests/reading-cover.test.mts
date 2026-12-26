import test from "node:test";
import assert from "node:assert/strict";
import { strFromU8, unzipSync } from "fflate";
import {
  parseCustomCover,
  MAX_COVER_BYTES,
  MAX_COVER_EDGE,
} from "../src/lib/domain/reading-cover.ts";
import { newBook, editBook, parseBook, applyBook } from "../src/lib/domain/reading.ts";
import { emptyOrganizer, type Organizer } from "../src/lib/domain/organizer.ts";
import { cleanAction, mergeShelf, projectShelf, type Shelf } from "../src/lib/domain/shelf-sync.ts";
import { emptyTables, planRestore } from "../src/lib/domain/backup.ts";
import { fullCsvZip } from "../src/lib/domain/backup-csv.ts";
import { emptyGuest } from "../src/lib/guest/store.ts";
import { restore } from "../src/lib/guest/backup.ts";
import { saveOrganizer } from "../src/lib/guest/shelf.ts";

const prefix = "data:image/jpeg;base64,";
// Two solid-color 2 x 3 JPEGs, sequential and progressive. No file or network I/O.
const jpeg =
  "/9j/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAADAAIDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAQP/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCOAEX/2Q==";
const progressive =
  "/9j/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wgARCAADAAIDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAT/xAAVAQEBAAAAAAAAAAAAAAAAAAABAv/aAAwDAQACEAMQAAABjBH/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAEFAn//xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAEDAQE/AX//xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAECAQE/AX//xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAY/An//xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAE/IX//2gAMAwEAAgADAAAAEAv/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAEDAQE/EH//xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAECAQE/EH//xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAE/EH//2Q==";
const cover = prefix + jpeg;
const source = "https://example.test/cover.jpg";
function padded(size: number) {
  const bytes = Buffer.from(jpeg, "base64");
  const segment = Buffer.alloc(size - bytes.length);
  segment.writeUInt16BE(0xfffe, 0);
  segment.writeUInt16BE(segment.length - 2, 2);
  return (
    prefix + Buffer.concat([bytes.subarray(0, 2), segment, bytes.subarray(2)]).toString("base64")
  );
}
const draft = () => ({ ...newBook("manga"), title: "潮声", cover: source, customCover: cover });

test("自定义封面仅允许规范 JPEG，校验真实边长、解码后大小和完整边界", () => {
  assert.equal(parseCustomCover(cover), cover);
  assert.equal(parseCustomCover(prefix + progressive), prefix + progressive);
  assert.equal(parseCustomCover(padded(MAX_COVER_BYTES)), padded(MAX_COVER_BYTES));
  const large = Buffer.from(jpeg, "base64");
  const sof = large.indexOf(Buffer.from([0xff, 0xc0]));
  assert(sof > 0);
  large.writeUInt16BE(MAX_COVER_EDGE + 1, sof + 5);
  const zero = Buffer.from(jpeg, "base64");
  zero.writeUInt16BE(0, sof + 7);
  for (const bad of [
    null,
    42,
    "",
    source,
    "data:image/svg+xml;base64," + btoa("<svg/>"),
    prefix + btoa("<svg/>"),
    "data:image/png;base64," + jpeg,
    prefix + " /9j/",
    prefix + jpeg.replace("==", ""),
    prefix + jpeg.replace("Q==", "R=="),
    prefix + btoa("\xff\xd8\xff\xd9"),
    prefix + btoa(atob(jpeg).slice(0, -1)),
    prefix + btoa(atob(jpeg) + "after"),
    prefix + btoa(atob(jpeg).slice(0, 2) + "\xff\xdb\xff\xff" + atob(jpeg).slice(2)),
    prefix + large.toString("base64"),
    prefix + zero.toString("base64"),
    padded(MAX_COVER_BYTES + 1),
  ]) {
    assert.throws(() => parseBook({ ...draft(), customCover: bad }), { status: 422 });
  }
  assert.throws(() => parseBook({ ...draft(), cover }), { status: 422 });
  assert(!Object.hasOwn(parseBook({ ...draft(), customCover: undefined }), "customCover"));
});

test("本机书架、JSON 备份及还原保留自定义封面，所有 CSV 均省略图像字节", () => {
  const guest = emptyGuest();
  const comic = editBook(undefined, draft()).book!;
  const novel = editBook(undefined, {
    ...newBook("novel"),
    title: "长夜",
    customCover: prefix + progressive,
  }).book!;
  const organizer = { ...emptyOrganizer(), books: [comic, novel] };
  saveOrganizer(guest, { version: null, organizer });
  const doc = JSON.parse(
    JSON.stringify({
      schemaVersion: 2,
      exportedAt: new Date().toISOString(),
      tables: guest.tables,
    }),
  );
  const recovered = emptyGuest();
  restore(recovered, { file: doc, action: "apply", revision: "0" });
  const books = (recovered.tables.user_settings[0].organizer as Organizer).books;
  assert.deepEqual(books, organizer.books);
  const csv = unzipSync(fullCsvZip(recovered.tables));
  for (const bytes of Object.values(csv)) {
    const text = strFromU8(bytes);
    assert(!text.includes("data:image") && !text.includes(jpeg) && !text.includes(progressive));
  }
  assert(strFromU8(csv["reading.csv"]).includes(source));
  doc.tables.user_settings[0].organizer.books[0].customCover = "data:image/svg+xml;base64,WA==";
  assert(planRestore(doc, emptyTables()).preview.invalid.some((s) => s.includes("自定义封面")));
  assert.throws(() => restore(emptyGuest(), { file: doc, action: "apply", revision: "0" }), {
    status: 422,
  });
});

test("离线 +1、笔记合并、同步、主动移除和删除均不丢失来源封面", () => {
  const added = editBook(undefined, draft());
  const book = added.book!;
  const advance = editBook(book, { ...book, chapter: 1 });
  const rebased = editBook(book, {
    ...book,
    notes: [{ id: crypto.randomUUID(), body: "读感", location: "", day: "2026-01-01" }],
  });
  const base: Shelf = {
    cursor: "0",
    minutes: 24,
    settingsVersion: null,
    entries: [],
    organizer: null,
    index: { episodes: {}, links: {}, notes: {}, tags: [], assignments: {} },
  };
  const projected = projectShelf(
    base,
    [added, advance, rebased].map((action) => ({ action })),
  );
  const current = projected.organizer!.books![0];
  assert.equal(current.customCover, cover);
  assert.equal(current.chapter, 1);
  assert.equal(current.notes.length, 1);
  const fromServer = mergeShelf(base, {
    kind: "delta",
    cursor: "1",
    minutes: 24,
    settingsVersion: null,
    patch: { books: { [book.id]: current } },
  });
  assert.equal(fromServer.organizer!.books![0].customCover, cover);
  const clear = editBook(current, { ...current, customCover: undefined });
  const cleaned = cleanAction(JSON.parse(JSON.stringify(clear)));
  assert(cleaned.kind === "reading" && cleaned.coverAware);
  assert(!Object.hasOwn(cleaned.book!, "customCover"));
  const legacy = cleanAction({ ...clear, coverAware: undefined });
  assert(legacy.kind === "reading" && !legacy.coverAware);
  assert.throws(() => applyBook([current], legacy), { status: 409 });
  assert.equal(
    projectShelf(fromServer, [{ action: legacy }]).organizer!.books![0].customCover,
    cover,
  );
  assert.throws(() => cleanAction({ ...clear, book: { ...clear.book, customCover: "bad" } }), {
    status: 422,
  });
  const without = applyBook([current], cleaned);
  assert.equal(without[0].cover, source);
  assert.deepEqual(applyBook(without, editBook(without[0], null)), []);
  const removed = mergeShelf(fromServer, {
    kind: "delta",
    cursor: "2",
    minutes: 24,
    settingsVersion: null,
    patch: { books: { [book.id]: null } },
  });
  assert.deepEqual(removed.organizer?.books, []);
});
