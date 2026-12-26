// Only track requests for private data. Catalogue lookup errors are not sync failures.
const listeners = new Set<() => void>();
const failures = new Set<string>();
let pending = 0;
function notify() {
  for (const listener of listeners) listener();
}
export function subscribeSync(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("offline", listener);
  window.addEventListener("online", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("offline", listener);
    window.removeEventListener("online", listener);
  };
}
export function syncState() {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return "网络异常";
  return pending ? "正在同步" : failures.size ? "网络异常" : "已同步";
}
export function beginSync(path: string) {
  if (!/^\/api\/(?:library|account|dashboard|sync|backup)(?:\/|$)/.test(path)) return;
  pending++;
  notify();
  const key = path.split("/")[2];
  return (state: "success" | "failed" | "cancelled") => {
    pending--;
    if (state === "failed") failures.add(key);
    if (state === "success") failures.delete(key);
    notify();
  };
}
