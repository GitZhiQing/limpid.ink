import { adminRead, articleId, type IdContext } from "@/server/admin-route";
import { articleService } from "@/server/articles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request, context: IdContext) {
  return adminRead(request, async () => articleService().getAdminArticle(await articleId(context)));
}
