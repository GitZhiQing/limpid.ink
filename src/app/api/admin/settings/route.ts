import { z } from "zod";
import { revalidatePath } from "next/cache";
import { settingsSchema } from "@/lib/management";
import { adminRead, adminWrite } from "@/server/admin-route";
import { readSettings, saveSettings } from "@/server/settings";
import { renderMarkdown } from "@/server/markdown";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) { return adminRead(request, () => readSettings()); }
export async function PUT(request: Request) {
  return adminWrite(request, async (body, actor) => {
    // About text is omitted by the new settings form. Keep old clients version-checked.
    const { values: input, expectedVersion } = z.object({ values: settingsSchema.partial({ lineBreaks: true, aboutMarkdown: true, pageViews: true }), expectedVersion: z.number().int().nonnegative() }).strict().parse(body);
    const current = readSettings().values;
    const values = { ...input, lineBreaks: input.lineBreaks ?? current.lineBreaks, aboutMarkdown: input.aboutMarkdown ?? current.aboutMarkdown, pageViews: input.pageViews ?? current.pageViews };
    if (values.aboutMarkdown !== current.aboutMarkdown) await renderMarkdown(values.aboutMarkdown, undefined, { lineBreaks: values.lineBreaks });
    const result = saveSettings(values, expectedVersion, actor);
    revalidatePath("/", "layout");
    return result;
  });
}
