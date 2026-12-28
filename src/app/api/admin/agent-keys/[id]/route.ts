import { z } from "zod";
import { adminWrite, articleId, type IdContext } from "@/server/admin-route";
import { agentKeyService } from "@/server/agent-keys";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Revoke a key immediately. Existing requests have already been answered; later ones no longer pass. */
export async function DELETE(request: Request, context: IdContext) {
  return adminWrite(request, async (body, actor) => {
    z.object({}).strict().parse(body);
    return agentKeyService().revoke(await articleId(context), actor);
  });
}
