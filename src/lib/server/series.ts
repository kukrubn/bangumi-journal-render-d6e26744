import "server-only";
import { relatedAnime } from "@/lib/domain/series";
import { upstream } from "@/lib/server/bangumi";

// Only public catalogue information is exchanged. Both guest and cloud
// lookups share the public Bangumi queue, retry budget and response cache.
export async function relatedSubjects(id: number) {
  const raw = await upstream(null, "/v0/subjects/" + id + "/subjects", 30 * 60 * 1000);
  return relatedAnime(raw, id);
}
