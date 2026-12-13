import { adminRead } from "@/server/admin-route";
import { adminOverview } from "@/server/overview";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** The sidebar's counts, categories and most used tags. */
export async function GET(request: Request) {
  return adminRead(request, actorId => adminOverview(actorId));
}
