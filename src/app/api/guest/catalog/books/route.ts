import { jsonApi } from "@/lib/server/api";
import { books } from "@/lib/server/book-catalog";

export function GET(req: Request) {
  return jsonApi(req, () => books(new URL(req.url).searchParams));
}
