import { revalidatePath } from "next/cache";
import { versionSchema } from "@/lib/content";
import { adminWrite, articleId, type IdContext } from "@/server/admin-route";
import { momentService } from "@/server/moments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request, context: IdContext) {
  return adminWrite(request, async (body, actor) => {
    const result = momentService().unpublish(await articleId(context), versionSchema.parse(body).expectedVersion, actor);
    revalidatePath("/moments");
    return result;
  });
}
