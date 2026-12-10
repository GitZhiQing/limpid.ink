import { z } from "zod";
import { adminWrite, articleId, type IdContext } from "@/server/admin-route";
import { articleService } from "@/server/articles";
import { draftSchema } from "@/lib/content";
export const runtime = "nodejs";
export async function POST(request: Request, context: IdContext) {
  return adminWrite(request, async (body, actor) => {
    const input = z.discriminatedUnion("action", [
      z.object({ action: z.literal("preview"), baseRevisionId: z.uuid(), localDraft: draftSchema }).strict(),
      z.object({ action: z.literal("save"), baseRevisionId: z.uuid(), expectedVersion: z.number().int().positive(), draft: draftSchema, confirm: z.literal(true) }).strict()
    ]).parse(body);
    const id = await articleId(context);
    return input.action === "preview" ? articleService().mergePreview(id, input.baseRevisionId, input.localDraft, actor) : articleService().mergeSave(id, input.baseRevisionId, input.draft, input.expectedVersion, actor);
  });
}
