import { conflict } from "@/server/errors";
import { revalidatePath } from "next/cache";
import { aboutMarkdownSchema } from "@/lib/management";
import { versionSchema } from "@/lib/content";
import { adminRead, adminWrite } from "@/server/admin-route";
import { renderMarkdown } from "@/server/markdown";
import { publishAbout, readAbout, readSettings, saveAboutDraft } from "@/server/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const saveSchema = versionSchema.extend({ markdown: aboutMarkdownSchema });

export async function GET(request: Request) {
  return adminRead(request, () => readAbout());
}
export async function PUT(request: Request) {
  return adminWrite(request, (body, actor) => {
    const { expectedVersion, markdown } = saveSchema.parse(body);
    return saveAboutDraft(markdown, expectedVersion, actor);
  });
}
export async function POST(request: Request) {
  return adminWrite(request, async (body, actor) => {
    const { expectedVersion } = versionSchema.parse(body);
    const draft = readAbout();
    if (draft.version !== expectedVersion) throw conflict("关于页草稿已更新。", { currentVersion: draft.version });
    if (!draft.changed) return draft;
    await renderMarkdown(draft.markdown, undefined, { lineBreaks: readSettings().values.lineBreaks });
    const result = publishAbout(expectedVersion, actor);
    revalidatePath("/about");
    return result;
  });
}
