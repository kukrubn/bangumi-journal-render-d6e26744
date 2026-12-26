import "server-only";
import { createHash } from "node:crypto";
import { cookies } from "next/headers";
import { scopeCookie } from "@/lib/domain/shelf-sync";

// The public marker can unlock an offline snapshot on this device only. It is
// never accepted as proof of authentication by a server endpoint.
export async function markSession(req: Request, token: string, expires?: number) {
  const jar = await cookies();
  const scope = createHash("sha256")
    .update("journal-shelf-v1:" + token)
    .digest("base64url");
  if (jar.get(scopeCookie)?.value !== scope || expires !== undefined) {
    const ends = expires ?? Number(token.split(".")[token.startsWith("m1.") ? 2 : 0]);
    jar.set(scopeCookie, scope, {
      path: "/",
      sameSite: "lax",
      httpOnly: false,
      maxAge: Math.max(0, Math.floor(ends - Date.now() / 1000)),
      secure:
        new URL(req.url).protocol === "https:" || !!process.env.VERCEL || process.env.RENDER === "true",
    });
  }
  return scope;
}
