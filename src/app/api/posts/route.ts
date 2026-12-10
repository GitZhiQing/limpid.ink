import { parseArchive } from "@/lib/archive";
import { articleService } from "@/server/articles";
import { errorResponse } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    const result = articleService().listPublicPosts(parseArchive(new URL(request.url).searchParams));
    return Response.json({ ...result, items: result.items.map(({ markdown: _source, ...item }) => item) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return errorResponse(error); }
}
