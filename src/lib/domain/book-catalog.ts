import { parseSubjectId } from "./bangumi.ts";
import { AppError, httpUrl, integer } from "./library.ts";
import type { Book, Format, Publication, ReadingKind } from "./reading.ts";

export type BookSeed = Partial<
  Pick<
    Book,
    | "original"
    | "author"
    | "artist"
    | "format"
    | "publication"
    | "cover"
    | "url"
    | "bangumiId"
    | "neodbId"
    | "totalVolumes"
    | "totalChapters"
    | "latestChapter"
    | "tags"
  >
> & { title: string };
export type BookHit = { seed: BookSeed; url: string; label: string };
export type BookPage = { items: BookHit[]; more: boolean; fallback?: boolean };
export type BookProvider = "bangumi" | "neodb";

const ncode = /^n\d{4}[a-z]{1,3}$/i;
const neoId = /^[a-zA-Z0-9]{22}$/;
const numberId = /^[1-9]\d{0,15}$/;
const titleLimit = 120;

// An external reading link is an editable local bookmark. Never pass it through
// as a lookup term, including chapter suffixes, referral codes and fragments.
export function readingLink(raw: string, kind: ReadingKind): BookSeed | null {
  const value = raw.trim();
  if (kind === "novel" && ncode.test(value))
    return {
      title: "",
      format: "jp_web",
      url: "https://ncode.syosetu.com/" + value.toLowerCase() + "/",
    };
  if (!value.includes("/") && !value.includes(".")) return null;
  let url: URL;
  try {
    url = new URL(value.includes("://") ? value : "https://" + value);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol) || url.port || url.username || url.password) return null;
  const { hostname, pathname, searchParams } = url;
  const link = (format: Format, canonical: string): BookSeed => ({
    title: "",
    format,
    url: "https://" + canonical,
  });
  if (kind === "novel") {
    const narou = /^\/(n\d{4}[a-z]{1,3})(?:\/\d+)?\/?$/i.exec(pathname);
    if (hostname === "ncode.syosetu.com" && narou)
      return link("jp_web", "ncode.syosetu.com/" + narou[1].toLowerCase() + "/");
    const kakuyomu = /^\/works\/(\d{1,30})(?:\/episodes\/\d+)?\/?$/.exec(pathname);
    if (hostname === "kakuyomu.jp" && kakuyomu)
      return link("jp_web", "kakuyomu.jp/works/" + kakuyomu[1]);
    const qidian = /^\/book\/(\d{1,16})\/?$/.exec(pathname);
    if (["www.qidian.com", "m.qidian.com", "qidian.com"].includes(hostname) && qidian)
      return link("cn_web", "www.qidian.com/book/" + qidian[1] + "/");
    if (["www.jjwxc.net", "m.jjwxc.net"].includes(hostname)) {
      const id =
        pathname === "/onebook.php"
          ? searchParams.get("novelid")
          : /^\/book2?\/(\d+)\/?$/.exec(pathname)?.[1];
      if (id && numberId.test(id)) return link("cn_web", "www.jjwxc.net/onebook.php?novelid=" + id);
    }
  } else {
    const bilibili = /^\/detail\/mc(\d{1,16})\/?$/.exec(pathname);
    if (hostname === "manga.bilibili.com" && bilibili)
      return link("cn_manga", "manga.bilibili.com/detail/mc" + bilibili[1]);
    const id = searchParams.get("titleId");
    if (hostname === "comic.naver.com" && pathname === "/webtoon/list" && id && numberId.test(id))
      return link("kr_manga", "comic.naver.com/webtoon/list?titleId=" + id);
  }
  return null;
}

export function lookupTerm(raw: string, selected: BookProvider, asTitle = false) {
  const value = raw.trim();
  if (!value || /[\u0000-\u001f\u007f]/.test(value))
    throw new AppError(422, "请输入有效的书名或条目 ID");
  if (!asTitle && selected === "bangumi" && /^\d+$/.test(value))
    return { provider: selected, q: String(parseSubjectId(value)), byId: true };
  if (!asTitle && selected === "neodb" && neoId.test(value))
    return { provider: selected, q: value, byId: true };
  if (
    /(?:[a-z]+:\/\/|^(?:\/\/|https?:|javascript:|file:|data:|mailto:|blob:|content:)|[\w.-]+\.[a-z]{2,}[/?#]|[?&#](?:access_token|token|key|session|password|secret)=)/i.test(
      value,
    )
  ) {
    try {
      const url = new URL(value.includes("://") ? value : "https://" + value);
      if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port)
        throw Error();
      if (url.hostname === "neodb.social") {
        const id = /^\/book\/(\w+)\/?$/.exec(url.pathname)?.[1];
        if (id && neoId.test(id)) return { provider: "neodb" as const, q: id, byId: true };
        throw Error();
      }
      return { provider: "bangumi" as const, q: String(parseSubjectId(url.href)), byId: true };
    } catch {
      throw new AppError(422, "未识别这个链接，可手动添加并填入阅读地址");
    }
  }
  if (value.length > titleLimit) throw new AppError(422, "书名最长 120 个字符");
  return { provider: selected, q: value, byId: false };
}

export const pageSize = 20;

export function bookQuery(params: URLSearchParams) {
  const kind = params.get("kind");
  const provider = params.get("provider");
  if (kind !== "manga" && kind !== "novel") throw new AppError(422, "请选择漫画或小说");
  if (provider !== "bangumi" && provider !== "neodb") throw new AppError(422, "无效的图书来源");
  const page = integer(params.get("page"), 1, 20, "页码") ?? 1;
  const term = lookupTerm(params.get("q") ?? "", provider, params.get("title") === "1");
  if (term.byId && page !== 1) throw new AppError(422, "条目无需分页");
  return { ...term, kind, page, refresh: term.byId && params.get("refresh") === "1" } as const;
}

const object = (raw: unknown): Record<string, unknown> =>
  raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
const clean = (raw: unknown, limit = 300) =>
  typeof raw === "string"
    ? raw
        .replace(/[\u0000-\u001f\u007f]/g, " ")
        .trim()
        .slice(0, limit)
        .replace(/[\ud800-\udbff]$/, "")
        .trim() || null
    : null;
const count = (raw: unknown, max = 10_000_000) =>
  typeof raw === "number" && Number.isInteger(raw) && raw > 0 && raw <= max ? raw : null;
function names(raw: unknown) {
  if (!Array.isArray(raw)) return clean(raw, 160);
  const values = raw
    .map((item) => clean(object(item).v ?? object(item).name ?? item, 160))
    .filter(Boolean);
  return clean([...new Set(values)].join("、"), 160);
}
function labels(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [
    ...new Set(raw.map((x) => clean(object(x).name ?? x, 32)).filter((x): x is string => !!x)),
  ];
}
export function catalogImage(raw: unknown, provider: BookProvider) {
  try {
    const u = new URL(httpUrl(raw) || "");
    if (
      u.port ||
      u.href.length > 1500 ||
      !(provider === "neodb"
        ? u.pathname.startsWith("/m/")
        : /^\/(?:r\/\d{1,4}\/)?pic\/cover\//.test(u.pathname))
    )
      return null;
    if (
      provider === "neodb"
        ? u.hostname !== "neodb.social"
        : !["lain.bgm.tv", "bgm.tv"].includes(u.hostname)
    )
      return null;
    u.protocol = "https:";
    u.hash = "";
    if (!/^\?v=\d+$/.test(u.search)) u.search = "";
    return u.href;
  } catch {
    return null;
  }
}

function formatOf(kind: ReadingKind, tags: string[]): Format {
  const has = (re: RegExp) => tags.some((x) => re.test(x));
  if (kind === "manga") {
    if (has(/^(韩国|韓國|韩漫|韩国漫画|韓漫)$/)) return "kr_manga";
    if (has(/^(中国|中國|中国大陆|国漫|国产|中国漫画|中国台湾|中国香港|港漫)$/)) return "cn_manga";
    if (has(/^(日本|日漫|日本漫画)$/)) return "jp_manga";
  } else {
    if (has(/^(日本网文|日网文|小説家になろう|カクヨム)$/)) return "jp_web";
    if (
      has(/^(中文网文|国产网文|起点|晋江|中国网络小说)$/) ||
      (has(/^(中国|中国大陆|国产)$/) && has(/^(网文|网络小说|网络文学)$/))
    )
      return "cn_web";
    if (has(/^(轻小说|輕小說|轻小说系列|ライトノベル)$/)) return "light_novel";
  }
  return "other";
}

function publicationOf(tags: string[]): Publication {
  const groups = [
    ["hiatus", /^(休刊|休载|休載|休刊中)$/],
    ["finished", /^(完结|完結|已完结|已完結|完结作)$/],
    ["ongoing", /^(连载中|連載中)$/],
  ] as const;
  return groups.find(([, pattern]) => tags.some((t) => pattern.test(t)))?.[0] ?? "unknown";
}

export function bangumiBook(raw: unknown, kind: ReadingKind): BookHit | null {
  const v = object(raw);
  const bangumiId = count(v.id, 2147483647);
  const original = clean(v.name);
  const title = clean(v.name_cn) || original;
  if (v.type !== 1 || !bangumiId || !title || v.nsfw === true) return null;
  const meta = labels(v.meta_tags),
    tags = [...new Set([...meta, ...labels(v.tags)])];
  const platform = clean(v.platform);
  const category = v.cat ?? v.category;
  const isManga = category === 1001 || platform === "漫画";
  const isNovel = category === 1002 || platform === "小说" || platform === "轻小说";
  if (platform === "画集" || platform === "公式书" || category === 1003) return null;
  if (kind === "manga" ? isNovel : isManga) return null;
  if (
    !isManga &&
    !isNovel &&
    !tags.some((t) =>
      kind === "manga"
        ? /^(漫画|韩漫|国漫|漫画系列)$/.test(t)
        : /^(小说|轻小说|网文|网络小说)$/.test(t),
    )
  )
    return null;
  const info = Array.isArray(v.infobox) ? v.infobox.map(object) : [];
  const get = (...keys: string[]) =>
    keys.map((k) => names(info.find((f) => f.key === k)?.value)).find(Boolean) ?? null;
  // Prefer the catalog's editorial tags when community tags disagree.
  const status = publicationOf(meta);
  const publication = status === "unknown" ? publicationOf(tags) : status;
  const format = formatOf(kind, meta);
  const series = v.series === true || meta.includes("系列");
  const label =
    (kind === "manga" ? "漫画" : "小说") +
    (series ? "系列" : meta.includes("单行本") ? "单行本" : "单册");
  const images = object(v.images);
  const cover =
    ["common", "large", "medium", "small", "grid"]
      .map((size) => catalogImage(images[size], "bangumi"))
      .find(Boolean) ?? null;
  // The database's total_episodes counts catalogued records. It is not a
  // release cursor. A serial's current count must not trigger completion.
  const active = publication === "ongoing" || publication === "hiatus";
  const chapters = count(v.eps);
  return {
    url: "https://bgm.tv/subject/" + bangumiId,
    label,
    seed: {
      title,
      original: original === title ? null : original,
      author: get("原作", "作者", "原案", "脚本"),
      artist: get("作画", "插图", "插画", "イラスト", "绘画"),
      format: format === "other" ? formatOf(kind, tags) : format,
      publication,
      cover,
      bangumiId,
      totalChapters: active ? null : chapters,
      latestChapter: active ? chapters : null,
      totalVolumes: count(v.volumes),
      tags: tags.slice(0, 12),
    },
  };
}

export function neoBook(raw: unknown, kind: ReadingKind): BookHit | null {
  const v = object(raw);
  const title = clean(v.display_title) || clean(v.title);
  const id = clean(v.uuid, 80);
  if (v.category !== "book" || !title || !id || !neoId.test(id)) return null;
  const tags = labels(v.tags).filter((tag) => !/^(public|private)$/i.test(tag));
  const format = formatOf(kind, tags);
  const original = clean(v.orig_title);
  const url = "https://neodb.social/book/" + id;
  return {
    url,
    label: "图书" + (v.pub_year && count(v.pub_year, 9999) ? " · " + v.pub_year : ""),
    seed: {
      title,
      original: original === title ? null : original,
      author: names(v.author),
      format,
      cover: catalogImage(v.cover_image_url, "neodb"),
      neodbId: id,
      url,
      tags: tags.slice(0, 12),
    },
  };
}

// Treat persisted browser data like any other input. Project only the public
// preview fields. Never keep a reading address, tracking parameters or a draft.
export function publicBookPage(
  value: unknown,
  provider: BookProvider,
  kind: ReadingKind,
): BookPage {
  const raw = object(value);
  if (!Array.isArray(raw.items) || raw.items.length > pageSize || typeof raw.more !== "boolean")
    throw new AppError(502, "图书目录格式已变化，请重试");
  const items = raw.items.map((item) => {
    const hit = object(item),
      data = object(hit.seed);
    const title = clean(data.title),
      label = clean(hit.label, 80);
    const id = count(data.bangumiId, 2147483647);
    const neo =
      typeof hit.url === "string" &&
      /^https:\/\/neodb\.social\/book\/([a-zA-Z0-9]{22})$/.exec(hit.url)?.[1];
    const bgm = provider === "bangumi";
    if (
      !title ||
      !label ||
      typeof hit.url !== "string" ||
      (bgm
        ? !id || hit.url !== "https://bgm.tv/subject/" + id
        : !neo || (data.neodbId && data.neodbId !== neo))
    )
      throw new AppError(502, "图书来源不匹配，请重试");
    const formats =
      kind === "manga" ? ["cn_manga", "jp_manga", "kr_manga"] : ["light_novel", "cn_web", "jp_web"];
    const seed: BookSeed = {
      title,
      original: clean(data.original),
      author: clean(data.author, 160),
      artist: clean(data.artist, 160),
      cover: catalogImage(data.cover, provider),
      format:
        typeof data.format === "string" && formats.includes(data.format)
          ? (data.format as Format)
          : "other",
      publication:
        typeof data.publication === "string" &&
        ["ongoing", "finished", "hiatus"].includes(data.publication)
          ? (data.publication as Publication)
          : "unknown",
      totalVolumes: count(data.totalVolumes),
      totalChapters: count(data.totalChapters),
      latestChapter: count(data.latestChapter),
      tags: labels(data.tags).slice(0, 12),
      ...(bgm ? { bangumiId: id } : { neodbId: neo as string, url: hit.url }),
    };
    return { url: hit.url, label, seed };
  });
  return { items, more: raw.more, fallback: raw.fallback === true };
}
