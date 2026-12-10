import { setupSchema } from "@/lib/account";
import { hasAdministrator, setupAdministrator } from "@/server/admin-account";
import { readConfig } from "@/server/config";
import { getDatabase } from "@/server/db";
import { conflict } from "@/server/errors";
import { checkWriteOrigin, errorResponse, json, readJson } from "@/server/http";
import { limitRequest } from "@/server/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Open only while the site has no owner: the first visitor of /admin creates the single account.
// Afterwards every request is refused; account changes happen on the signed-in account page.
export async function POST(request: Request) {
  try {
    checkWriteOrigin(request);
    const context = getDatabase();
    if (hasAdministrator(context)) throw conflict("博主账号已经创建，请直接登录。");
    limitRequest(context, "admin:setup", 10, 60 * 1000);
    const input = setupSchema.parse(await readJson(request, 8 * 1024));
    await setupAdministrator(context, readConfig(), input);
    return json({ created: true }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
