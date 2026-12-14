import { z } from "zod";
import { adminRead, adminWrite } from "@/server/admin-route";
import { backupService } from "@/server/backups";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The browser needs only the last completed backup time. Inventory, paths and recovery stay on the host.
export async function GET(request: Request) {
  return adminRead(request, async () => ({ latestAt: await backupService().latestAt() }));
}

export async function POST(request: Request) {
  return adminWrite(request, async (body, actor) => {
    z.object({ action: z.literal("create") }).strict().parse(body);
    const { item, verified, auditRecorded } = await backupService().create(actor);
    return { item: { id: item.id, createdAt: item.createdAt }, verified, auditRecorded };
  });
}
