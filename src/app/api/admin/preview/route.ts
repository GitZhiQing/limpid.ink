import { z } from "zod";
import { adminWrite } from "@/server/admin-route";
import { renderMarkdown } from "@/server/markdown";
import { readSettings } from "@/server/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  return adminWrite(request, body => {
    const { markdown } = z.object({ markdown: z.string() }).strict().parse(body);
    return renderMarkdown(markdown, undefined, { lines: true, lineBreaks: readSettings().values.lineBreaks });
  }, { preview: true });
}
