import { revalidatePath } from "next/cache";
import { versionSchema } from "@/lib/content";
import { adminWrite, articleId, type IdContext } from "@/server/admin-route";
import { articleService } from "@/server/articles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request, context: IdContext) {
  return adminWrite(request, async (body, actorId) => {
    const { expectedVersion } = versionSchema.parse(body);
    const result = articleService().unpublish(await articleId(context), expectedVersion, actorId);
    revalidatePath("/"); revalidatePath("/archive"); revalidatePath(`/posts/${result.slug}`);
    return result;
  });
}
