// The clock uses a wall-time anchor so it survives a suspended tab and a process restart.
// Only clock state is local. Saved minutes and notes use the regular reading journal.
export type ReadingClock = {
  bookId: string;
  id: string;
  startedAt: number | null;
  elapsed: number;
  focus: boolean;
  finished: boolean;
};
export const focusDuration = 25 * 60_000;
export const timerEvent = "journal-reading-timer";
export type TimerCommand = "pause" | "resume" | "finish";

export function elapsedTime(clock: ReadingClock, now: number) {
  const ms = clock.elapsed + (clock.startedAt === null ? 0 : Math.max(0, now - clock.startedAt));
  return clock.focus ? Math.min(focusDuration, ms) : ms;
}

export function isFinished(clock: ReadingClock, now: number) {
  return clock.finished || (clock.focus && elapsedTime(clock, now) >= focusDuration);
}

export function updateClock(clock: ReadingClock, command: TimerCommand, now: number): ReadingClock {
  if (isFinished(clock, now)) return clock;
  if (command === "resume") return { ...clock, startedAt: clock.startedAt ?? now };
  return {
    ...clock,
    startedAt: null,
    elapsed: elapsedTime(clock, now),
    finished: command === "finish",
  };
}

// Starting another book pauses, but never drops, an unfinished local session.
export function setClock(clocks: ReadingClock[], next: ReadingClock, now: number): ReadingClock[] {
  const others = clocks.filter((c) => c.bookId !== next.bookId);
  if (next.startedAt === null || isFinished(next, now)) return [next, ...others];
  return [next, ...others.map((c) => updateClock(c, "pause", now))];
}

export function clockText(ms: number) {
  const seconds = Math.floor(ms / 1000);
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
}

export function sessionSummary(
  before: number,
  after: number,
  minutes: number,
  actual: number,
  average: number | null,
) {
  // Same main-chapter convention as the daily history: 12.5 -> 13 adds chapter 13.
  const chapters = Math.max(0, Math.floor(after) - Math.floor(before));
  const estimate = average && chapters ? Math.round(average * chapters) : 0;
  const speed =
    minutes > 0 && (actual || estimate) ? Math.round((actual || estimate) / minutes) : null;
  return { chapters, estimate, speed };
}

// Corrupt device storage must not prevent opening or saving progress.
export function parseClocks(raw: string | null): ReadingClock[] {
  if (!raw) return [];
  try {
    const list: unknown = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list.filter(
      (c) =>
        c &&
        typeof c.id === "string" &&
        typeof c.bookId === "string" &&
        (c.startedAt === null || (Number.isSafeInteger(c.startedAt) && c.startedAt >= 0)) &&
        Number.isSafeInteger(c.elapsed) &&
        c.elapsed >= 0 &&
        typeof c.focus === "boolean" &&
        typeof c.finished === "boolean" &&
        (!c.finished || c.startedAt === null),
    );
  } catch {
    return [];
  }
}

export function timerKey(ownerId: string) {
  return "journal-reading-timers:" + ownerId;
}
export function goalKey(ownerId: string) {
  return "journal-reading-goal:" + ownerId;
}

export function readGoal(ownerId: string): number {
  try {
    const value = Number(localStorage.getItem(goalKey(ownerId)));
    return Number.isInteger(value) && value >= 1 && value <= 1440 ? value : 0;
  } catch {
    return 0;
  }
}
