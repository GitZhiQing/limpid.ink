import { adminRead } from "@/server/admin-route";
import { searchAdmin } from "@/server/search";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Search across the admin (?q=): a few articles, moments, categories, tags and images each. */
export async function GET(request: Request) {
  return adminRead(request, actorId => searchAdmin(new URL(request.url).searchParams.get("q") ?? "", actorId));
}
