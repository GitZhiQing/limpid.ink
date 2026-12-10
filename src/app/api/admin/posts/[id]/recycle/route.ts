import { z } from "zod";
import { adminWrite, articleId, type IdContext } from "@/server/admin-route";
import { articleService } from "@/server/articles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const input = z.object({ expectedVersion: z.number().int().positive() }).strict();

// Move an unpublished article to the recycle bin. Nothing is erased; restoring is POST .../recycle/restore.
export async function POST(request: Request, context: IdContext) {
  return adminWrite(request, async (body, actorId) => articleService().recycle(await articleId(context), input.parse(body).expectedVersion, actorId));
}
