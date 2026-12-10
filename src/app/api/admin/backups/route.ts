import { z } from "zod";
import { adminRead, adminWrite } from "@/server/admin-route";
import { backupService } from "@/server/backups";
import { backupIdSchema } from "@/lib/backup";

export const runtime = "nodejs";
export async function GET(request: Request) {
  return adminRead(request, () => backupService().list(z.coerce.number().int().min(1).max(100000).default(1).parse(new URL(request.url).searchParams.get("page") ?? undefined)));
}
export async function POST(request: Request) {
  return adminWrite(request, async (body, actor) => {
    const input = z.discriminatedUnion("action", [
      z.object({ action: z.literal("create") }).strict(),
      z.object({ action: z.literal("verify"), id: backupIdSchema }).strict(),
      z.object({ action: z.literal("restore"), id: backupIdSchema, confirmIsolation: z.literal(true) }).strict(),
      z.object({ action: z.literal("retention") }).strict()
    ]).parse(body);
    const service = backupService();
    if (input.action === "create") return service.create(actor);
    if (input.action === "verify") return service.verify(input.id, actor);
    if (input.action === "restore") return service.restore(input.id, actor);
    return service.retention();
  });
}
