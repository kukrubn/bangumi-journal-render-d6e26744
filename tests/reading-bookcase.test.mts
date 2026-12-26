import test from "node:test";
import assert from "node:assert/strict";
import { strFromU8, unzipSync } from "fflate";
import { newBook, editBook, parseBook } from "../src/lib/domain/reading.ts";
import {
  parseExtra,
  parseVolume,
  hasBookcaseDetails,
  maxSpineBytes,
  maxCabinets,
} from "../src/lib/domain/reading-extra.ts";
import {
  blank,
  inventory,
  layer,
  ordinal,
  inCabinet,
  cabinetNames,
  priceInCents,
} from "../src/lib/domain/reading-bookcase.ts";
import { emptyOrganizer } from "../src/lib/domain/organizer.ts";
import { fullCsvZip } from "../src/lib/domain/backup-csv.ts";
import { emptyGuest } from "../src/lib/guest/store.ts";
import { saveOrganizer } from "../src/lib/guest/shelf.ts";
import { restore } from "../src/lib/guest/backup.ts";

const old = { ...newBook("manga"), title: "雨中的信", totalVolumes: 5 };
const copy = (n: number) => ({ ...blank(old, n), id: crypto.randomUUID(), owned: true });
const image =
  "data:image/jpeg;base64,/9j/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAADAAIDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAQP/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCOAEX/2Q==";

test("旧分卷兼容，书柜和购藏详情跟随漫画与小说进度同步", () => {
  const first = copy(1);
  assert.deepEqual(parseVolume(first), first);
  assert(!hasBookcaseDetails(parseExtra({ volumes: [first] })));
  assert(hasBookcaseDetails(parseExtra({ volumes: [{ ...first, priceCents: 0 }] })));
  const extra = parseExtra({
    volumes: [
      {
        ...first,
        priceCents: 2599,
        channel: " 书店 ",
        boughtOn: "2026-01-10",
        edition: "限定",
        spineColor: "#fcfDe0",
        spineText: "第一夜",
        spineImage: image,
      },
    ],
    cabinets: [
      { name: " 居家 ", position: 2 },
      { name: "书桌", position: 9 },
    ],
  });
  assert.equal(extra.volumes[0].channel, "书店");
  assert.equal(extra.cabinets?.[0].name, "居家");
  assert(hasBookcaseDetails(extra));
  for (const kind of ["manga", "novel"] as const) {
    const b = editBook(undefined, { ...newBook(kind), title: "山风", extra }).book!;
    const next = editBook(b, { ...b, volume: 1 }).book!;
    const parsed = parseBook(JSON.parse(JSON.stringify(next)));
    assert.deepEqual(parsed.extra?.volumes, extra.volumes);
    assert.deepEqual(parsed.extra?.cabinets, extra.cabinets);
  }
});

test("数字正卷差额、特别篇和购入价分别计算，远端卷号最多取一排", () => {
  const special = { ...copy(3), kind: "special", priceCents: 0 };
  const b = {
    ...old,
    extra: parseExtra({
      volumes: [
        { ...copy(1), priceCents: 10 },
        { ...copy(5), priceCents: 20 },
        special,
        { ...copy(3), owned: false, priceCents: 1 },
      ],
    }),
  };
  const info = inventory(b);
  assert.deepEqual(info, {
    extent: 5,
    priced: 4,
    cents: 31,
    owned: 3,
    missing: 3,
    gaps: [{ from: 2, to: 4 }],
  });
  assert.deepEqual(layer(b, info, "missing", 0).row.map(ordinal), [2, 3, 4]);
  assert(layer(b, info, "missing", 0).row[1].id);
  assert.equal(layer(b, info, "owned", 0).row.length, 3);
  const huge = { ...b, totalVolumes: 10000000 };
  const last = layer(huge, inventory(huge), "missing", 999999).row;
  assert(last.length <= 60);
  assert.equal(ordinal(last.at(-1)!), 10000000);
  assert.equal(ordinal({ ...copy(4), label: "4.5 卷" }), null);
  assert.equal(ordinal({ ...copy(4), label: "9".repeat(78) }), null);
});

test("按柜独立排序，不重复记账，拒绝非法金额、重复柜名、异常图片与非日期", () => {
  const a = {
    ...old,
    extra: parseExtra({
      cabinets: [
        { name: "甲", position: 5 },
        { name: "乙", position: 1 },
      ],
    }),
  };
  const b = {
    ...old,
    id: crypto.randomUUID(),
    extra: parseExtra({
      cabinets: [
        { name: "甲", position: 3 },
        { name: "乙", position: 9 },
      ],
    }),
  };
  assert.equal(cabinetNames([a, b]).length, 2);
  assert.deepEqual(inCabinet([a, b], "甲", true), [b, a]);
  assert.deepEqual(inCabinet([a, b], "乙", true), [a, b]);
  assert.deepEqual(inCabinet([a, b], "甲", false), [a, b]);
  assert.equal(inCabinet([a, b], "", true).length, 2);
  assert.equal(priceInCents("1.03"), 103);
  assert.equal(priceInCents("0.3"), 30);
  assert.equal(priceInCents("0"), 0);
  assert.equal(priceInCents(""), undefined);
  for (const text of ["1.223", "-1", "1e8", "NaN", "1000000"])
    assert.throws(() => priceInCents(text));
  const c = { name: "柜", position: 1 };
  for (const cabinets of [
    [c, { ...c, name: " 柜 " }],
    [{ ...c, position: 0 }],
    [{ ...c, name: " " }],
    Array.from({ length: maxCabinets + 1 }, (_, i) => ({ ...c, name: "柜" + i })),
  ])
    assert.throws(() => parseExtra({ cabinets }));
  for (const invalid of [
    { priceCents: -1 },
    { priceCents: 100000000 },
    { priceCents: 0.3 },
    { boughtOn: "2026-02-29" },
    { spineText: "x".repeat(61) },
    { spineColor: "red" },
    { spineImage: "javascript:foo" },
    { spineImage: "data:image/svg+xml;base64,AA==" },
    { spineImage: "data:image/jpeg;base64," + "A".repeat(maxSpineBytes * 2) },
  ])
    assert.throws(() => parseVolume({ ...copy(1), ...invalid }));
});

test("JSON 恢复保留书脊，CSV 有柜名和价格、无图片二进制", () => {
  const guest = emptyGuest();
  const book = editBook(undefined, {
    ...old,
    extra: parseExtra({
      cabinets: [{ name: "床头", position: 20 }],
      volumes: [{ ...copy(1), priceCents: 3600, spineImage: image, channel: "=公式" }],
    }),
  }).book!;
  const organizer = { ...emptyOrganizer(), books: [book] };
  saveOrganizer(guest, { version: null, organizer });
  const file = JSON.parse(
    JSON.stringify({
      schemaVersion: 2,
      exportedAt: new Date().toISOString(),
      tables: guest.tables,
    }),
  );
  const recovered = emptyGuest();
  restore(recovered, { file, action: "apply", revision: "0" });
  assert.deepEqual(recovered.tables.user_settings[0].organizer, organizer);
  const csv = unzipSync(fullCsvZip(recovered.tables));
  assert.match(strFromU8(csv["reading.csv"]), /床头（20）/);
  assert.match(strFromU8(csv["reading-volumes.csv"]), /36\.00/);
  assert.match(strFromU8(csv["reading-volumes.csv"]), /'=公式/);
  for (const data of Object.values(csv)) assert(!strFromU8(data).includes("data:image"));
});
