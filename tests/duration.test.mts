import assert from "node:assert/strict";
import test from "node:test";
import { rankDurations } from "../src/lib/domain/duration.ts";
import { normalizeSubject, mergeSource } from "../src/lib/domain/bangumi.ts";
import { cleanManual } from "../src/lib/domain/library.ts";
import { collectEpisodes } from "../src/lib/domain/schedule.ts";
import { emptyGuest } from "../src/lib/guest/store.ts";
import { edit, importSource, indexEpisodes } from "../src/lib/guest/shelf.ts";
import { replaceEpisodes } from "../src/lib/guest/journal.ts";

const entry = { id: "show", cover_url: null, title_cn: "测试番", title_original: null,
  watched_episodes: 3, total_episodes: 4, average_duration_seconds: null };
const ep = (episode_no: number, duration_seconds: number | null, sort_no = episode_no) =>
  ({ episode_no, duration_seconds, sort_no, air_date: null, title: "EP" + episode_no });
const titles = { show: [ep(2, 1270, 27), ep(1, 2224, 26), ep(4, 1500), ep(2.5, 210)] };

test("ranking uses all watched progress, distinct episode lengths, and only an explicit title average", () => {
  const rows = rankDurations([
    { ...entry, id: "unknown" },
    { ...entry, id: "average", average_duration_seconds: 1200 },
    entry,
    { ...entry, id: "unwatched", watched_episodes: 0 },
  ], titles);
  assert.deepEqual(rows.map(r => r.id), ["average", "show", "unknown"]);
  const [average, partial, unknown] = rows;
  assert.equal(average.totalSeconds, 3600);
  assert.equal(average.estimatedCount, 3);
  assert.equal(partial.totalSeconds, 3494);
  assert.equal(partial.exactCount, 2);
  assert.equal(partial.missingCount, 1);
  assert.deepEqual(partial.episodes.map(e => e.number), [1, 2]);
  assert.equal(unknown.totalSeconds, null);
  assert.equal(unknown.missingCount, 3);
  const [mixed] = rankDurations([{ ...entry, average_duration_seconds: 1400 }], titles);
  assert.equal(mixed.totalSeconds, 4894);
  assert.equal(mixed.exactCount, 2);
  assert.equal(mixed.estimatedCount, 1);
  const [large] = rankDurations([{ ...entry, watched_episodes: 2147483647 }], {});
  assert.equal(large.missingCount, 2147483647);
  assert.equal(large.episodes.length, 0);
});

test("complete absolute numbering can map to local episodes, ambiguous or fractional numbers cannot", () => {
  const absolute = [26, 27, 28, 29].map(sort_no => ({ ...ep(sort_no, 1500), episode_no: null }));
  assert.equal(rankDurations([entry], { show: absolute })[0].totalSeconds, 4500);
  assert.equal(rankDurations([entry], { show: absolute.slice(0, 2) })[0].totalSeconds, null);
  assert.equal(rankDurations([entry], { show: [ep(1, 2400), ep(1, 1200), ep(1.5, 120)] })[0].totalSeconds, null);
});

test("legacy progress remains useful when a chapter refresh supplies lengths, absent length stays unknown", async () => {
  const subject = normalizeSubject({
    id: 17, type: 2, name: "资料测试",
    infobox: [{key: "片长", value: "142 分钟"}, {key: "单集片长", value: "18–42 分钟"}],
  });
  assert.equal(subject.average_duration_seconds, null);
  const state = emptyGuest();
  const { entry: created } = importSource(state, subject);
  const row = state.tables.library_entries[0];
  edit(state, row, { version: row.version, values: { ...row, watched_episodes: 3 } });
  assert.equal(rankDurations([row], indexEpisodes(state))[0].totalSeconds, null);
  const data = [
    { ep: 1, duration_seconds: 2001, duration: "24:00" },
    { ep: 2, duration_seconds: 0, duration: "00:20:42" },
    { ep: 3, duration_seconds: 0, duration: "待定" },
  ];
  const episodes = await collectEpisodes(17, async () => ({ total: 3, offset: 0,
    data: data.map((v, i) => ({ ...v, id: i + 1, sort: i + 1, subject_id: 17, type: 0 })) }));
  replaceEpisodes(state, row, null, episodes, null);
  const [stats] = rankDurations([row], indexEpisodes(state));
  assert.equal(stats.totalSeconds, 3243);
  assert.equal(stats.missingCount, 1);
  const withAverage = normalizeSubject({ id: 17, name: "资料测试", type: 2,
    infobox: [{key: "单集片长", value: "21 分钟"}] });
  assert.equal(mergeSource(created, withAverage).average_duration_seconds, 1260);
  importSource(state, withAverage);
  assert.equal(rankDurations([row], indexEpisodes(state))[0].totalSeconds, 4503);
  const oldForm = cleanManual({ title_cn: "已有番" });
  const { average_duration_seconds: _absent, ...legacyFields } = oldForm;
  edit(state, row, { version: row.version, values: legacyFields });
  assert.equal(row.average_duration_seconds, 1260);
  assert(!row.locked_fields.includes("average_duration_seconds"));
  edit(state, row, { version: row.version, values: { ...row, average_duration_seconds: 1234 } });
  importSource(state, withAverage);
  assert.equal(row.average_duration_seconds, 1234);
  assert(row.locked_fields.includes("average_duration_seconds"));
});
