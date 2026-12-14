import { z } from "zod";
import { revalidatePath } from "next/cache";
import { adminWrite, articleId, type IdContext } from "@/server/admin-route";
import { commentService } from "@/server/comments";

export const runtime = "nodejs";
export async function PUT(request: Request, context: IdContext) {
  return adminWrite(request, async (body, actor) => {
    const { enabled } = z.object({ enabled: z.boolean() }).strict().parse(body);
    const result = commentService().setArticleEnabled(await articleId(context), enabled, actor);
    revalidatePath("/posts/[slug]", "page");
    return result;
  });
}
