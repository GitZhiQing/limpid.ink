import { z } from "zod";
import { adminRead, adminWrite } from "@/server/admin-route";
import { articleService } from "@/server/articles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return adminRead(request, () => {
    const params = new URL(request.url).searchParams;
    return { items: articleService().listAdminArticles(params.get("q") ?? "", params.get("status") ?? "all") };
  });
}
export async function POST(request: Request) {
  return adminWrite(request, (body, actorId) => {
    z.object({}).strict().parse(body);
    return articleService().createArticle(actorId);
  }, { status: 201 });
}
