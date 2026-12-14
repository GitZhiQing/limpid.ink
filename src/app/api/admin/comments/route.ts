import { commentFilter, commentPage } from "@/lib/comments";
import { adminRead, adminWrite } from "@/server/admin-route";
import { commentService } from "@/server/comments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  return adminRead(request, actor => {
    const params = new URL(request.url).searchParams;
    return commentService().manage(actor, commentFilter.parse(params.get("filter") ?? "all"), commentPage.parse(params.get("page") ?? undefined));
  });
}
export async function POST(request: Request) {
  return adminWrite(request, (body, actor) => commentService().moderate(body, actor));
}
