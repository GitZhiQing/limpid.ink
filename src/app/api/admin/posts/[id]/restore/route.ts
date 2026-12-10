import { publishSchema } from "@/lib/content";
import { adminWrite, articleId, type IdContext } from "@/server/admin-route";
import { articleService } from "@/server/articles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request, context: IdContext) {
  return adminWrite(request, async (body, actorId) => {
    const { expectedVersion, revisionId } = publishSchema.parse(body);
    return articleService().restore(await articleId(context), revisionId, expectedVersion, actorId);
  });
}
