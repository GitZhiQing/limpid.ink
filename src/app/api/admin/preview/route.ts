import { z } from "zod";
import { adminWrite } from "@/server/admin-route";
import { renderMarkdown } from "@/server/markdown";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  return adminWrite(request, body => renderMarkdown(z.object({ markdown: z.string() }).strict().parse(body).markdown, undefined, { lines: true }), { preview: true });
}
