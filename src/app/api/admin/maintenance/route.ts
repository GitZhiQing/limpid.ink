import { z } from "zod";
import { adminRead, adminWrite } from "@/server/admin-route";
import { maintenanceService } from "@/server/maintenance";
import { withSessionRegions } from "@/server/session-region";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Retain the existing device-management contract used by the account page.
export async function GET(request: Request) {
  return adminRead(request, (actor, session) => {
    z.literal("sessions").parse(new URL(request.url).searchParams.get("view"));
    return withSessionRegions(maintenanceService().sessions(actor, session));
  });
}
export async function POST(request: Request) {
  return adminWrite(request, (body, actor, session) => {
    const { action: _, ...values } = z.object({ action: z.literal("revoke") }).passthrough().parse(body);
    return maintenanceService().revoke(values, actor, session);
  });
}
