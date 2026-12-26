import { AppError } from "@/lib/domain/library";
import { ownerHeader, scopeCookie } from "@/lib/domain/shelf-sync";

type Session = { uid: string; scope: string; expire: (status: number) => void };
let session: Session | undefined;
export function marker(name = scopeCookie) {
  return (
    document.cookie
      .split(";")
      .map((c) => c.trim())
      .find((c) => c.startsWith(name + "="))
      ?.slice(name.length + 1) ?? ""
  );
}
export function bindSession(value?: Session) {
  session = value;
}
export function checkSession(status?: number) {
  if (!session) return;
  if (session.scope !== marker() || status === 412) {
    session.expire(412);
    throw new AppError(412, "账号已切换，正在重新加载");
  }
  if (status === 401) session.expire(401);
}
export function ownerHeaders(): Record<string, string> {
  checkSession();
  return session ? { [ownerHeader]: session.uid, "X-Journal-Session": session.scope } : {};
}
export function announceSession() {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel("journal-session");
  channel.postMessage("changed");
  channel.close();
}
