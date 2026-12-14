import { revalidatePath } from "next/cache";
import { publishSchema } from "@/lib/content";
import { adminWrite, articleId, type IdContext } from "@/server/admin-route";
import { articleService } from "@/server/articles";
import { conflict } from "@/server/errors";
import { renderMarkdown } from "@/server/markdown";
import { readSettings } from "@/server/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request, context: IdContext) {
  return adminWrite(request, async (body, actorId) => {
    const parsed = publishSchema.parse(body);
    const service = articleService();
    const id = await articleId(context);
    const before = service.getAdminArticle(id);
    if (before.draft.id !== parsed.revisionId) throw conflict("待发布草稿已经变化，请重新预览和确认。");
    await renderMarkdown(before.draft.markdown, undefined, { lineBreaks: readSettings().values.lineBreaks });
    const result = service.publish(id, parsed.revisionId, parsed.expectedVersion, actorId);
    // This runs only after SQLite's short write transaction has committed.
    revalidatePath("/"); revalidatePath("/archive"); revalidatePath(`/posts/${result.slug}`);
    if (before.slug !== result.slug) revalidatePath(`/posts/${before.slug}`);
    return result;
  });
}
