import { AppError } from "@/lib/domain/library";
import { body, jsonApi } from "@/lib/server/api";
import { developerConfig } from "@/lib/server/developer-auth";
import { hashPassword, resetHash } from "@/lib/server/account-credentials";
import { changePassword, checkReset } from "@/lib/server/member-store";
export function POST(req: Request) {
  return jsonApi(req, async () => {
    const c = developerConfig();
    if (!c?.database) throw new AppError(403, "此站点没有启用重置链接");
    const { token, password } = await body(req);
    const digest = resetHash(token);
    if (typeof password !== "string") throw new AppError(422, "请填写新密码");
    await checkReset(c.database, digest);
    await changePassword(c.database, null, null, digest, await hashPassword(password));
    return { ok: true };
  });
}
