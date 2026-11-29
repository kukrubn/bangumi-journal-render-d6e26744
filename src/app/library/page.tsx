import { CollectionPage } from "@/features/collection-page";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { guestCookie } from "@/lib/guest-mode";
export const dynamic = "force-dynamic";
export default async function LibraryPage() {
  if ((await cookies()).get(guestCookie)?.value === "1") redirect("/guest");
  return <CollectionPage view="library" />;
}
