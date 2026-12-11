import { articleService } from "@/server/articles";
import { errorResponse } from "@/server/http";
import { renderMarkdown } from "@/server/markdown";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request, context: { params: Promise<{ slug: string }> }) {
  try {
    const { slug } = await context.params;
    const result = articleService().getPublicPost(slug);
    if (result.redirect) return new Response(null, { status: 308, headers: { Location: new URL(`/posts/${result.redirect}`, request.url).href, "Cache-Control": "no-store" } });
    const { markdown, ...post } = result.post!;
    return Response.json({ ...post, ...(await renderMarkdown(markdown, undefined, { wait: true })) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return errorResponse(error); }
}
