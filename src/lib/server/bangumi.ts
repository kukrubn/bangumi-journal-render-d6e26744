import "server-only";
import { resilientSearch } from "@/lib/domain/bangumi-search";
import { AppError, shanghaiDay } from "@/lib/domain/library";
import { calendarDays, normalizeSubject, preview, type SubjectPreview } from "@/lib/domain/bangumi";
import { databaseError, type Db } from "@/lib/supabase/server";
import { collectEpisodes } from "@/lib/domain/schedule";

const host = "https://api.bgm.tv";
const cache = new Map<string, { expires: number; value: unknown }>();
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
function retrySeconds(raw: string | null) {
  if (!raw) return 0;
  const seconds = /^\d+$/.test(raw) ? Number(raw) : (Date.parse(raw) - Date.now()) / 1000;
  return Number.isFinite(seconds) ? Math.max(0, Math.min(2147483647, Math.ceil(seconds))) : 0;
}
// Public catalogue lookups never open a database session or receive a library identity.
let guestNextRequest = 0;
async function slot(db: Db | null) {
  if (!db) {
    const now = Date.now();
    const wait = Math.max(0, guestNextRequest - now);
    if (wait > 2400)
      throw new AppError(429, "Bangumi 请求较多，请稍后重试", Math.ceil(wait / 1000));
    guestNextRequest = now + wait + 600;
    if (wait) await sleep(wait);
    return;
  }
  const until = Date.now() + 2600;
  for (;;) {
    const { data, error } = await db.rpc("bangumi_request_slot", { p_backoff_seconds: 0 }).single();
    if (error) databaseError(error);
    if (data.granted) return;
    const ms = Math.max(50, Date.parse(data.retry_at) - Date.now() + 35);
    if (!Number.isFinite(ms) || Date.now() + ms > until)
      throw new AppError(
        429,
        "Bangumi 请求较多，请稍后重试",
        Math.max(1, Math.ceil(ms / 1000)) || 2,
      );
    await sleep(ms);
  }
}
type RequestBudget = { attempts?: number; timeoutMs?: number };
const pending = new Map<string, Promise<unknown>>();
export async function upstream(
  db: Db | null,
  path: string,
  ttl: number,
  payload?: object,
  budget: RequestBudget = {},
): Promise<unknown> {
  const key = path + JSON.stringify(payload ?? null),
    hit = cache.get(key);
  if (ttl > 0 && hit && hit.expires > Date.now()) return hit.value;
  // Share only anonymous, cacheable catalogue reads. Account and collection reads keep their own session.
  if (db || ttl <= 0) return fetchUpstream(db, path, ttl, payload, budget, key);
  const active = pending.get(key);
  if (active) return active;
  const result = fetchUpstream(null, path, ttl, payload, budget, key);
  pending.set(key, result);
  try {
    return await result;
  } finally {
    pending.delete(key);
  }
}
async function fetchUpstream(
  db: Db | null,
  path: string,
  ttl: number,
  payload: object | undefined,
  { attempts = 3, timeoutMs = 8000 }: RequestBudget,
  key: string,
) {
  const ua = process.env.BANGUMI_USER_AGENT?.trim();
  if (!ua) throw new AppError(503, "请在 .env.local 中配置 BANGUMI_USER_AGENT 并重启");
  for (let attempt = 0; attempt < attempts; attempt++) {
    await slot(db);
    let res: Response | undefined;
    try {
      res = await fetch(host + path, {
        method: payload ? "POST" : "GET",
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          "User-Agent": ua,
          Accept: "application/json",
          ...(payload ? { "Content-Type": "application/json" } : {}),
        },
        body: payload ? JSON.stringify(payload) : undefined,
      });
    } catch {
      /* Timeout or unavailable network. Retry reads only. */
    }
    if (res?.ok) {
      let value: unknown;
      try {
        value = await res.json();
      } catch {
        throw new AppError(502, "Bangumi 返回了无法解析的资料");
      }
      if (ttl > 0) {
        if (cache.size >= 128) cache.delete(cache.keys().next().value!);
        cache.set(key, { value, expires: Date.now() + ttl });
      }
      return value;
    }
    if (res?.body) await res.body.cancel().catch(() => {});
    if (res?.status === 404) throw new AppError(404, "Bangumi 条目不存在或不可见");
    const backoff =
      retrySeconds(res?.headers.get("retry-after") ?? null) || (res?.status === 429 ? 2 : 0);
    if (backoff && res && (res.status === 429 || res.status >= 500)) {
      if (db) {
        const { error } = await db.rpc("bangumi_request_slot", { p_backoff_seconds: backoff });
        if (error) databaseError(error);
      } else guestNextRequest = Math.max(guestNextRequest, Date.now() + backoff * 1000);
      if (backoff > 2 || attempt + 1 === attempts)
        throw new AppError(429, "Bangumi 正在限流，请稍后重试", backoff);
    } else if (res && res.status < 500 && res.status !== 408)
      throw new AppError(503, "Bangumi 未接受此请求，请稍后重试或改用条目 ID");
    if (attempt + 1 < attempts)
      await sleep(Math.max(backoff * 1000, 300 * 2 ** attempt) + Math.random() * 140);
  }
  throw new AppError(502, "暂时无法连接 Bangumi，请重试或手动添加");
}
export function mainEpisodes(db: Db | null, subject: number) {
  return collectEpisodes(subject, (offset) =>
    upstream(db, "/v0/episodes?subject_id=" + subject + "&type=0&limit=100&offset=" + offset, 0),
  );
}
export async function collectionPage(db: Db, username: string, offset: number) {
  try {
    return await upstream(
      db,
      "/v0/users/" +
        encodeURIComponent(username) +
        "/collections?subject_type=2&limit=20&offset=" +
        offset,
      0,
    );
  } catch (error) {
    if (error instanceof AppError && error.status === 404)
      throw new AppError(404, "Bangumi 用户不存在或其收藏不可见");
    throw error;
  }
}
export async function calendarWeekday(db: Db | null, id: number) {
  try {
    return calendarDays(await upstream(db, "/calendar", 3600000))[id] ?? null;
  } catch (e) {
    if (!(e instanceof AppError) || e.status === 401 || e.status === 403) throw e;
    return null;
  }
}
export function searchCatalog(
  db: Db | null,
  type: 1 | 2,
  keyword: string,
  offset: number,
  limit: number,
) {
  return resilientSearch(
    (path, ttl, payload) =>
      upstream(db, path, ttl, payload, {
        attempts: payload ? 2 : 1,
        timeoutMs: payload ? 4250 : 5500,
      }),
    type,
    keyword,
    offset,
    limit,
  );
}
export async function searchSubjects(db: Db | null, keyword: string, offset: number) {
  const page = await searchCatalog(db, 2, keyword, offset, 12);
  const data = page.data.map(preview).filter((s): s is SubjectPreview => !!s);
  return { data, nextOffset: page.nextOffset, fallback: page.fallback };
}
export async function getSubjectMetadata(db: Db | null, id: number) {
  const raw = await upstream(db, "/v0/subjects/" + id, 6 * 3600000);
  const subject = normalizeSubject(raw);
  if (subject.bangumi_id !== id) throw new AppError(502, "Bangumi 返回了不同的条目 ID");
  return subject;
}
export async function getSubject(db: Db | null, id: number) {
  const subject = await getSubjectMetadata(db, id);
  const today = shanghaiDay();
  if (subject.end_date && subject.end_date <= today) return subject;
  const weekday = await calendarWeekday(db, id);
  return weekday
    ? {
        ...subject,
        air_weekday: weekday,
        release_pattern: "weekly" as const,
        calendar_seen_on: today,
      }
    : subject;
}
