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
    const { values, expectedVersion } = z.object({ values: settingsSchema, expectedVersion: z.number().int().nonnegative() }).strict().parse(body);
    await renderMarkdown(values.aboutMarkdown);
    const result = saveSettings(values, expectedVersion, actor);
    revalidatePath("/", "layout");
    return result;
  });
}
