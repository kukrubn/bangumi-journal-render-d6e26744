import { AppError } from "@/lib/domain/library";
import { cleanProfile } from "@/lib/domain/profile";
import { normalizeLoginName } from "@/lib/domain/member-login";
import { body, ownerApi } from "@/lib/server/api";
import { canManageInvites, usesJournalAccounts, type Owner } from "@/lib/supabase/server";
import {
  authenticateDeveloper,
  developerConfig,
  setDeveloperSession,
} from "@/lib/server/developer-auth";
import { accountByEmail, changePassword, issueReset, profile } from "@/lib/server/member-store";
import { hashPassword } from "@/lib/server/account-credentials";

function config(actor: Owner) {
  const c = developerConfig();
  if (!c?.database || !usesJournalAccounts(actor)) throw new AppError(403, "此账号未启用站点账号管理");
  return { ...c, database: c.database };
}
export function GET(req: Request) {
  return ownerApi(req, async (actor) => {
    if (!usesJournalAccounts(actor)) return { supported: false };
    return { supported: true, profile: await profile(config(actor).database, actor.uid) };
  });
}
export function PATCH(req: Request) {
  return ownerApi(req, async (actor) => ({
    profile: await profile(config(actor).database, actor.uid, cleanProfile(await body(req))),
  }));
}
export function POST(req: Request) {
  return ownerApi(req, async (actor) => {
    const c = config(actor);
    const input = await body(req);
    if (typeof input.current !== "string" || !input.current) throw new AppError(422, "请填写当前密码");
    const account = await authenticateDeveloper(c, actor.email, input.current);
    if (account?.uid !== actor.uid) throw new AppError(403, "当前密码有误");
    if (input.action === "issue") {
      if (!canManageInvites(actor)) throw new AppError(403, "只有管理员可以签发重置链接");
      if (typeof input.login !== "string" || input.login.length > 254 || !input.login.trim())
        throw new AppError(422, "请填写要重置的邮箱或登录号");
      const login = normalizeLoginName(input.login);
      const target = login === c.email ? c : await accountByEmail(c.database, login);
      if (!target) throw new AppError(404, "未找到这个账号，请核对邮箱或登录号");
      return issueReset(c.database, actor.uid, target.uid);
    }
    if (
      input.action !== "change" ||
      typeof input.password !== "string" ||
      input.password === input.current
    )
      throw new AppError(422, "请设置与当前密码不同的新密码");
    const hash = await hashPassword(input.password);
    const expected = actor.uid === c.uid && account.hash === c.hash ? null : account.hash;
    await changePassword(c.database, actor.uid, expected, null, hash);
    await setDeveloperSession(req, c, { uid: actor.uid, email: actor.email, hash });
    return { ok: true };
  });
}
