import { volumeKinds, volumeStates, cadenceLabels } from "./reading-extra.ts";
import { formatLabels, readingLabels } from "./reading-stats.ts";
import { parseOrganizer } from "./organizer.ts";
import { strToU8, zipSync } from "fflate";
import { fieldsFor, backupTables, type BackupRow, type Tables } from "./backup.ts";
import { watchLabels } from "./library.ts";

// Quote every cell. Keep embedded CR/LF and quotes and neutralize spreadsheet formulas.
export function csvCell(value: unknown): string {
  let s =
    value === null || value === undefined
      ? ""
      : typeof value === "object"
        ? JSON.stringify(value)
        : String(value);
  if (typeof value === "string" && (/^[\t\r\n]/.test(s) || /^\s*[=+\-@＝＋－＠]/u.test(s)))
    s = "'" + s;
  return '"' + s.replaceAll('"', '""') + '"';
}
function csv(headers: string[], rows: unknown[][]) {
  return (
    "\uFEFF" + [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n"
  );
}
function values(row: BackupRow, cols: string[]) {
  return cols.map((c) => {
    // user_settings.csv includes the nested organizer alongside reading.csv.
    // Preserve the rest of the row without leaking image bytes into a spreadsheet.
    const value = row[c];
    if (
      c === "organizer" &&
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      value.books
    )
      return {
        ...value,
        books: value.books.map(({ customCover, ...metadata }) => {
          if (!metadata.extra) return metadata;
          return {
            ...metadata,
            extra: {
              ...metadata.extra,
              volumes: metadata.extra.volumes.map((v) => ({
                ...v,
                spineImage: v.spineImage?.startsWith("data:") ? undefined : v.spineImage,
              })),
            },
          };
        }),
      };
    return value;
  });
}
export function libraryCsv(tables: Tables) {
  const tagNames = new Map(tables.personal_tags.map((t) => [t.id, t.name]));
  const tags = new Map<string, string[]>();
  for (const t of tables.entry_tags) {
    const id = String(t.entry_id);
    if (!tags.has(id)) tags.set(id, []);
    tags.get(id)!.push(String(tagNames.get(t.tag_id) ?? ""));
  }
  return csv(
    [
      "本地 UUID",
      "Bangumi ID",
      "中文名",
      "原名",
      "观看状态",
      "已看集数",
      "计划集数",
      "个人评分",
      "首播日",
      "载体",
      "维基标签",
      "社区标签",
      "个人标签",
      "个人短评",
    ],
    tables.library_entries.map((r) => [
      ...values(r, ["id", "bangumi_id", "title_cn", "title_original"]),
      watchLabels[r.watch_status as keyof typeof watchLabels],
      ...values(r, [
        "watched_episodes",
        "total_episodes",
        "personal_rating",
        "premiere_date",
        "platform",
        "meta_tags",
        "community_tags",
      ]),
      (tags.get(String(r.id)) ?? []).join("、"),
      r.review,
    ]),
  );
}
export function fullCsvZip(tables: Tables) {
  const files: Record<string, Uint8Array> = {};
  for (const table of backupTables) {
    // A database awaiting migration can still export its original seven tables.
    if (table === "watch_events" && !Array.isArray(tables.watch_events)) continue;
    const columns = fieldsFor(table);
    files[table + ".csv"] = strToU8(
      csv(
        columns,
        tables[table].map((r) => values(r, columns)),
      ),
    );
  }
  const raw = tables.user_settings[0]?.organizer;
  const books = raw ? parseOrganizer(raw).books : undefined;
  if (books?.length) {
    files["reading.csv"] = strToU8(
      csv(
        [
          "书籍ID",
          "类型",
          "书名",
          "原名",
          "作者",
          "绘者",
          "分类",
          "状态",
          "卷",
          "章/话",
          "总卷数",
          "总章/话",
          "最新章节",
          "已读字数",
          "分钟",
          "评分",
          "标签",
          "短评",
          "链接",
          "关联动画ID",
          "更新周期",
          "基准日",
          "每次更新量",
          "养书目标",
          "目标单位",
          "估计每章字数",
          "上次阅读时间",
          "来源封面链接",
          "自定义封面",
          "书柜（柜内排序）",
          "分卷花费（元）",
        ],
        books.map((b) => [
          b.id,
          b.kind === "novel" ? "小说" : "漫画",
          b.title,
          b.original,
          b.author,
          b.artist,
          formatLabels[b.format],
          readingLabels[b.status],
          b.volume,
          b.chapter,
          b.totalVolumes,
          b.totalChapters,
          b.latestChapter,
          b.words,
          b.minutes,
          b.rating,
          b.tags.join("、"),
          b.review,
          b.url,
          b.animeId,
          b.extra ? cadenceLabels[b.extra.cadence] : null,
          b.extra?.anchor,
          b.extra?.intervalSize,
          b.extra?.goal,
          b.extra?.goal ? (b.extra.goalUnit === "words" ? "字" : "章/话") : null,
          b.extra?.wordsPerChapter,
          b.extra?.lastReadAt,
          b.cover,
          b.customCover ? "是" : "否",
          b.extra?.cabinets?.map((c) => c.name + "（" + c.position + "）").join("、"),
          b.extra?.volumes.some((v) => v.priceCents != null)
            ? (b.extra.volumes.reduce((sum, v) => sum + (v.priceCents ?? 0), 0) / 100).toFixed(2)
            : null,
        ]),
      ),
    );
    files["reading-volumes.csv"] = strToU8(
      csv(
        [
          "书籍ID",
          "分卷ID",
          "卷名",
          "类型",
          "状态",
          "已拥有",
          "已读页数",
          "总页数",
          "阅读日",
          "评分",
          "感想",
          "封面",
          "购入价（元）",
          "购买日期",
          "购买渠道",
          "版本",
          "书脊颜色",
          "书脊文字",
          "书脊图片",
        ],
        books.flatMap((b) =>
          (b.extra?.volumes ?? []).map((v) => [
            b.id,
            v.id,
            v.label,
            volumeKinds[v.kind],
            volumeStates[v.status],
            v.owned ? "是" : "否",
            v.page,
            v.pages,
            v.date,
            v.rating,
            v.review,
            v.cover,
            v.priceCents == null ? null : (v.priceCents / 100).toFixed(2),
            v.boughtOn,
            v.channel,
            v.edition,
            v.spineColor,
            v.spineText,
            v.spineImage?.startsWith("data:")
              ? "自定义图片"
              : v.spineImage === "cover"
                ? "沿用封面"
                : v.spineImage,
          ]),
        ),
      ),
    );
    files["reading-notes.csv"] = strToU8(
      csv(
        ["书籍ID", "日期", "位置", "笔记"],
        books.flatMap((b) => b.notes.map((n) => [b.id, n.day, n.location, n.body])),
      ),
    );
    files["reading-days.csv"] = strToU8(
      csv(
        ["书籍ID", "日期", "章/话", "卷", "分钟", "字数"],
        books.flatMap((b) =>
          b.events.map((e) => [b.id, e.day, e.chapters, e.volumes, e.minutes, e.words]),
        ),
      ),
    );
  }
  return zipSync(files);
}
