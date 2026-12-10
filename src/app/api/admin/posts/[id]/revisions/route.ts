import { z } from "zod";
import { adminRead, articleId, type IdContext } from "@/server/admin-route";
import { articleService } from "@/server/articles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request, context: IdContext) {
  return adminRead(request, async () => {
    const params = new URL(request.url).searchParams;
    const before = params.has("before") ? z.coerce.number().int().positive().parse(params.get("before")) : Number.MAX_SAFE_INTEGER;
    return articleService().listRevisions(await articleId(context), before);
  });
}
