import { saveReading } from "@/lib/server/reading";
import { cookies } from "next/headers";
import { AppError } from "@/lib/domain/library";
import { cleanAction, cursorNumber, type Delta, type Reply } from "@/lib/domain/shelf-sync";
import { body, checkOwnerHeader, jsonApi } from "@/lib/server/api";
import { devCookie, developerConfig } from "@/lib/server/developer-auth";
import { profile } from "@/lib/server/member-store";
import { markSession } from "@/lib/server/shelf-session";
import {
  canManageInvites,
  databaseError,
  requireSession,
  requireOwner,
  serverDb,
  usesJournalAccounts,
} from "@/lib/supabase/server";
import type { Json } from "@/types/database";

function sync(req: Request) {
  return jsonApi(req, async (headers): Promise<Reply> => {
    const params = new URL(req.url).searchParams;
    const input = req.method === "POST" ? await body(req) : null;
    const cursor = cursorNumber(input ? input.cursor : params.get("cursor"));
    const action = input ? cleanAction(input.action) : null;
    const db = await serverDb(headers);
    const actor = action?.kind === "reading" ? await requireOwner(db) : await requireSession(db);
    checkOwnerHeader(req, actor.uid, !!action || cursor !== null);
    if (action?.kind === "reading") await saveReading(actor, action);
    const siteAccount = usesJournalAccounts(actor);
    const database = siteAccount ? developerConfig()?.database : null;
    const [result, details] = await Promise.all([
      action && action.kind !== "reading"
        ? db.rpc("apply_shelf_action", { p_action: action as Json, p_since: cursor })
        : db.rpc("read_shelf_changes", { p_since: cursor }),
      database && (params.has("profile") || cursor === null)
        ? profile(database, actor.uid)
        : undefined,
    ]);
    let { data, error } = result;
    // Older PWA bundles cannot merge per-title changes.
    const reply = data as Delta | null;
    if (
      !error &&
      params.get("reading") !== "2" &&
      reply?.kind === "delta" &&
      (reply.patch.books || reply.organizer !== undefined)
    ) {
      ({ data, error } = await db.rpc("read_shelf_changes", { p_since: null }));
    }
    if (error?.code === "PJ409" && action?.kind === "undo")
      throw new AppError(409, "撤销已过期或观看进度已变化");
    if (error) databaseError(error);
    if (!data) throw new AppError(503, "片单暂时不可用");
    const token = actor.sessionId ?? (await cookies()).get(devCookie)?.value;
    if (!token) throw new AppError(401, "登录已过期");
    return {
      scope: await markSession(req, token, actor.expiresAt),
      owner: {
        uid: actor.uid,
        email: actor.email,
        siteAccount,
        admin: canManageInvites(actor),
        profile: details,
      },
      delta: data as Delta,
      ack: action?.id,
    };
  });
}
export { sync as GET, sync as POST };
