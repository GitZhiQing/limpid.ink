import { adminRead, adminWrite } from "@/server/admin-route";
import { purgeTrash } from "@/server/trash";
import { listTrash } from "@/server/overview";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Recovery still goes through the original per-kind endpoints. No wildcard deletion.
export async function DELETE(request: Request) {
  return adminWrite(request, (body, actor) => purgeTrash(body, actor));
}
export async function GET(request: Request) {
  return adminRead(request, actorId => ({ items: listTrash(actorId) }));
}
