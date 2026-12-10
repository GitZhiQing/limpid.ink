import { z } from "zod";
import { adminRead, adminWrite } from "@/server/admin-route";
import { maintenanceService } from "@/server/maintenance";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  return adminRead(request, (actor, session) => {
    const params = new URL(request.url).searchParams;
    const view = z.enum(["audit", "sessions", "checks", "overview"]).default("audit").parse(params.get("view") ?? undefined);
    const service = maintenanceService();
    if (view === "overview") return service.overview(actor, session);
    if (view === "sessions") return service.sessions(actor, session);
    if (view === "checks") return { items: service.checks(actor) };
    return service.audits(Object.fromEntries([...params.entries()].filter(([key]) => key !== "view")), actor);
  });
}
export async function POST(request: Request) {
  return adminWrite(request, (body, actor, session) => {
    const input = z.union([
      z.object({ action: z.literal("check") }).strict(),
      z.object({ action: z.literal("revoke"), scope: z.literal("others"), confirm: z.literal(true) }).strict(),
      z.object({ action: z.literal("revoke"), scope: z.literal("one"), id: z.string().min(1).max(150), createdAt: z.iso.datetime(), confirm: z.literal(true) }).strict()
    ]).parse(body);
    if (input.action === "check") return maintenanceService().check(actor);
    const { action: _, ...values } = input;
    return maintenanceService().revoke(values, actor, session);
  });
}
