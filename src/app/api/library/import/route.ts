import { ownerApi, body } from "@/lib/server/api";
import { importSubject } from "@/lib/server/library";
import { importStatus } from "@/lib/domain/bangumi";
export function POST(req: Request) {
  return ownerApi(req, async (a) => {
    const input = await body(req);
    return importSubject(a, input.subjectId, importStatus(input.status));
  });
}
