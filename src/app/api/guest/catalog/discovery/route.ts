import { jsonApi } from "@/lib/server/api";
import { discover } from "@/lib/server/discovery";

export function GET(req: Request) {
  return jsonApi(req, () => discover(new URL(req.url).searchParams));
}
