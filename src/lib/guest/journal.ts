import { operationId } from "../domain/operation-id.ts";
import { AppError, optionalText, uuid, version, shanghaiDay } from "../domain/library.ts";
import { cleanLink, cleanNote } from "../domain/journal.ts";
import type { collectEpisodes } from "../domain/schedule.ts";
import { changed, stamps } from "./shelf.ts";
import type { GuestState, LocalEntry } from "./store.ts";

export function journal(
  state: GuestState,
  entry: string,
  method: string,
  p: Record<string, unknown>,
) {
  const t = state.tables;
  if (p.kind === "tag") {
    if (method === "POST") {
      const name = optionalText(p.name);
      if (!name) throw new AppError(422, "请填写标签名称");
      let tag = t.personal_tags.find((tag) => tag.name.toLowerCase() === name.toLowerCase());
      if (!tag) {
        tag = { ...stamps(), name, id: operationId() };
        t.personal_tags.push(tag);
      }
      if (!t.entry_tags.some((a) => a.entry_id === entry && a.tag_id === tag.id))
        t.entry_tags.push({ entry_id: entry, tag_id: tag.id });
    } else if (method === "DELETE") {
      const id = uuid(p.id);
      t.entry_tags = t.entry_tags.filter((a) => a.entry_id !== entry || a.tag_id !== id);
    } else throw new AppError(405, "不支持此标签操作");
  } else {
    if (p.kind !== "note" && p.kind !== "link") throw new AppError(422, "记录类型无效");
    const id = uuid(p.id);
    const rows = p.kind === "note" ? t.notes : t.watch_links;
    const row = rows.find((n) => n.id === id);
    const conflict = () => new AppError(409, "记录已更改，请重新打开后重试");
    if (method !== "POST" && (!row || row.entry_id !== entry || row.version !== version(p.version)))
      throw conflict();
    if (method === "DELETE") {
      rows.splice(
        rows.findIndex((n) => n.id === id),
        1,
      );
    } else {
      const values = p.kind === "note" ? cleanNote(p) : cleanLink(p);
      if (method === "PATCH" && row) {
        Object.assign(row, values);
        changed(row);
      } else if (method === "POST") {
        if (row) {
          if (
            row.entry_id !== entry ||
            Object.entries(values).some(([k, v]) => row[k as keyof typeof row] !== v)
          )
            throw conflict();
          return { saved: true };
        }
        const base = { ...stamps(), id, entry_id: entry };
        if ("url" in values) t.watch_links.push({ ...base, ...values });
        else t.notes.push({ ...base, ...values });
      } else throw new AppError(405, "不支持此操作");
    }
  }
  state.revision++;
  return { saved: true };
}

export function replaceEpisodes(
  state: GuestState,
  row: LocalEntry,
  previous: string | null,
  episodes: Awaited<ReturnType<typeof collectEpisodes>>,
  day: number | null,
) {
  if (row.schedule_fetched_at !== previous) return { saved: false };
  const all = state.tables.episode_schedule;
  const manual = all.filter((ep) => ep.entry_id === row.id && ep.manually_edited);
  const existing = new Map(
    all
      .filter((ep) => ep.entry_id === row.id && !ep.manually_edited)
      .map((ep) => [ep.bangumi_episode_id, ep]),
  );
  state.tables.episode_schedule = all.filter((ep) => ep.entry_id !== row.id || ep.manually_edited);
  for (const ep of episodes) {
    if (
      manual.some(
        (m) =>
          m.bangumi_episode_id === ep.id ||
          (m.bangumi_episode_id === null &&
            (m.sort_no === ep.sort_no || (m.episode_no ?? m.sort_no) === ep.episode_no)),
      )
    )
      continue;
    const { id: bangumi_episode_id, ...values } = ep;
    const old = existing.get(bangumi_episode_id);
    if (old) {
      if (
        old.sort_no !== ep.sort_no ||
        old.episode_no !== ep.episode_no ||
        old.title !== ep.title ||
        old.air_date !== ep.air_date ||
        (ep.duration_seconds != null && old.duration_seconds !== ep.duration_seconds)
      ) {
        Object.assign(old, values, { duration_seconds: ep.duration_seconds ?? old.duration_seconds ?? null });
        changed(old);
      }
      state.tables.episode_schedule.push(old);
    } else {
      state.tables.episode_schedule.push({
        ...stamps(),
        ...values,
        id: operationId(),
        bangumi_episode_id,
        duration_seconds: ep.duration_seconds ?? null,
        entry_id: row.id,
        manually_edited: false,
      });
    }
  }
  if (day !== null) {
    row.calendar_seen_on = shanghaiDay();
    if (!row.locked_fields.includes("air_weekday")) row.air_weekday = day;
    if (!row.locked_fields.includes("release_pattern")) row.release_pattern = "weekly";
  }
  row.schedule_fetched_at = new Date().toISOString();
  changed(row);
  state.revision++;
  return { saved: true };
}
