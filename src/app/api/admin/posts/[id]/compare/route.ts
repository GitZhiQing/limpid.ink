import { z } from "zod";
import { adminRead, articleId, type IdContext } from "@/server/admin-route";
import { articleService } from "@/server/articles";
export const runtime = "nodejs";
export async function GET(request: Request, context: IdContext) {
  return adminRead(request, async actor => {
    const params = new URL(request.url).searchParams;
    return articleService().compare(await articleId(context), z.uuid().parse(params.get("from")), z.uuid().parse(params.get("to")), actor);
  });
}
