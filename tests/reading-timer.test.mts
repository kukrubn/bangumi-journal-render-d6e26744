import test from "node:test";
import assert from "node:assert/strict";
import {
  clockText,
  elapsedTime,
  focusDuration,
  goalKey,
  isFinished,
  parseClocks,
  readGoal,
  sessionSummary,
  setClock,
  timerKey,
  updateClock,
  type ReadingClock,
} from "../src/lib/domain/reading-timer.ts";

const start = Date.parse("2026-12-01T13:15:07Z");
const first: ReadingClock = {
  bookId: "comic",
  id: "a",
  startedAt: start,
  elapsed: 0,
  finished: false,
  focus: false,
};

test("切出、暂停、恢复和结束均按实际经过的时间计算，重开窗口不重置", () => {
  const timer = parseClocks(JSON.stringify([first]))[0];
  assert.equal(elapsedTime(timer, start - 10), 0);
  assert.equal(clockText(elapsedTime(timer, start + 3600000 + 13000)), "01:00:13");
  const paused = updateClock(timer, "pause", start + 42000);
  assert.equal(elapsedTime(paused, start + 7200000), 42000);
  const running = updateClock(paused, "resume", start + 7200000);
  const end = updateClock(running, "finish", start + 7200000 + 18000);
  assert.equal(elapsedTime(end, start + 86400000), 60000);
  assert.equal(isFinished(end, start + 86400000), true);
  assert.deepEqual(updateClock(end, "resume", start + 86400000), end);
});

test("番茄钟只累计专注时长，长时间后台后自动封顶", () => {
  const timer = { ...first, focus: true };
  assert.equal(isFinished(timer, start + focusDuration - 1), false);
  const paused = updateClock(timer, "pause", start + focusDuration - 1);
  assert.equal(isFinished(paused, start + 86400000), false);
  const resumed = updateClock(paused, "resume", start + 86400000);
  assert.equal(isFinished(resumed, start + 86400001), true);
  assert.equal(elapsedTime(timer, start + 86400000), 25 * 60000);
});

test("同账号开始新作品自动暂停上一本，更换账号不共用计时和日目标", () => {
  const second: ReadingClock = { ...first, id: "b", bookId: "novel", startedAt: start + 8000 };
  const records = setClock([first], second, start + 8000);
  assert.equal(records.length, 2);
  assert.equal(records[1].startedAt, null);
  assert.equal(records[1].elapsed, 8000);
  const resumed = setClock(
    records,
    updateClock(records[1], "resume", start + 18000),
    start + 18000,
  );
  assert.equal(resumed.length, 2);
  assert.equal(resumed[0].bookId, "comic");
  assert.equal(resumed[1].elapsed, 10000);
  assert.notEqual(timerKey("guest"), timerKey("cloud"));
  assert.notEqual(goalKey("guest"), goalKey("cloud"));
  assert.equal(readGoal("guest"), 0);
  assert.deepEqual(parseClocks("bad"), []);
  assert.deepEqual(parseClocks(JSON.stringify([{ ...first, elapsed: -1 }, null, first])), [first]);
});

test("总结区分估算与实填，以实填优先，不向实际统计写入估值", () => {
  assert.deepEqual(sessionSummary(386, 392, 42, 0, 3000), {
    chapters: 6,
    estimate: 18000,
    speed: 429,
  });
  assert.deepEqual(sessionSummary(386, 392, 42, 21000, 3000), {
    chapters: 6,
    estimate: 18000,
    speed: 500,
  });
  assert.deepEqual(sessionSummary(19, 13, 42, 0, 3000), { chapters: 0, estimate: 0, speed: null });
  assert.equal(sessionSummary(12, 12.5, 0, 0, null).chapters, 0);
  assert.deepEqual(sessionSummary(12.5, 13, 0, 0, null), {
    chapters: 1,
    estimate: 0,
    speed: null,
  });
});
