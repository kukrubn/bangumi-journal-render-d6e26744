import { AppError, type Entry } from "@/lib/domain/library";
import { beginSync } from "./sync-status";
import { checkSession, ownerHeaders } from "./offline/session";
export type Saved = {
  entry: Entry;
  suggestCompletion?: boolean;
  created?: boolean;
  advanced?: boolean;
  replayed?: boolean;
  undoRequestId?: string;
};
let guestDocument = false;
export function isGuestDocument() {
  if (typeof window !== "undefined" && /^\/guest(?:\/|$)/.test(window.location.pathname))
    guestDocument = true;
  return guestDocument;
}
export async function request<T>(
  path: string,
  method = "GET",
  data?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  if (isGuestDocument()) {
    const { guestRequest } = await import("./guest/transport");
    return (await guestRequest(path, method, data, signal)) as T;
  }
  const finish = beginSync(path);
  try {
    const response = await send<T>(path, method, data, signal);
    finish?.("success");
    return response;
  } catch (e) {
    finish?.(signal?.aborted || (e instanceof AppError && e.status < 500) ? "cancelled" : "failed");
    throw e;
  }
}
async function send<T>(path: string, method: string, data?: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: {
      ...ownerHeaders(),
      ...(data === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
    cache: "no-store",
    signal,
  });
  const result = await res.json().catch(() => null);
  if (!path.startsWith("/api/auth/") && !(path === "/api/account" && method === "POST" && res.ok))
    checkSession(res.status);
  if (!res.ok || !result) {
    if (res.status === 401 && !path.startsWith("/api/auth/") && !path.startsWith("/api/library/sync"))
      window.location.replace("/login?expired=1");
    throw new AppError(
      res.status,
      result?.error || "网络请求未完成，请重试",
      Number(res.headers.get("Retry-After")) || undefined,
    );
  }
  return result as T;
}
export function message(e: unknown) {
  return e instanceof AppError ? e.message : "网络连接中断，请重试";
}
export { operationId } from "./domain/operation-id";
