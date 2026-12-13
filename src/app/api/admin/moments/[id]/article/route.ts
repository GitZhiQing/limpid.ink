import { z } from "zod";
import { adminWrite, articleId, type IdContext } from "@/server/admin-route";
import { momentService } from "@/server/moments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A new article draft from this moment (plan 7.3). Returns the article. */
export async function POST(request: Request, context: IdContext) {
  return adminWrite(request, async (body, actor) => {
    z.object({}).strict().parse(body);
    return momentService().toArticle(await articleId(context), actor);
  }, { status: 201 });
}
