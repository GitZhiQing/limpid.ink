import { saveDraftSchema } from "@/lib/content";
import { adminWrite, articleId, type IdContext } from "@/server/admin-route";
import { articleService } from "@/server/articles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function PUT(request: Request, context: IdContext) {
  return adminWrite(request, async (body, actorId) => {
    const parsed = saveDraftSchema.parse(body);
    return articleService().saveDraft(await articleId(context), parsed.draft, parsed.expectedVersion, actorId, parsed.slugMode);
  });
}
