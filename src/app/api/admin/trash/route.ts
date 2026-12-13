import { adminRead } from "@/server/admin-route";
import { listTrash } from "@/server/overview";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Everything in the recycle bin: articles and images. Each is restored through its own endpoint. */
export async function GET(request: Request) {
  return adminRead(request, actorId => ({ items: listTrash(actorId) }));
}
