import { z } from "zod";
import { adminWrite, articleId, type IdContext } from "@/server/admin-route";
import { articleService } from "@/server/articles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const input = z.object({ expectedVersion: z.number().int().positive() }).strict();

export async function POST(request: Request, context: IdContext) {
  return adminWrite(request, async (body, actorId) => articleService().restoreFromRecycle(await articleId(context), input.parse(body).expectedVersion, actorId));
}
