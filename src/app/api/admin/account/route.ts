import { accountService } from "@/server/account";
import { adminRead, adminWrite } from "@/server/admin-route";
import { getDatabase } from "@/server/db";
import { limitRequest } from "@/server/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) { return adminRead(request, actor => accountService().read(actor)); }
export async function PUT(request: Request) {
  return adminWrite(request, (body, actor, sessionId) => {
    // Each change checks the current password; keep guessing it as slow as signing in.
    limitRequest(getDatabase(), `account:${actor}`, 10, 60 * 1000);
    return accountService().change(body, actor, sessionId);
  });
}
