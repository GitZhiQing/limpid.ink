import { z } from "zod";
import { mediaDescriptionSchema } from "@/lib/media";
import { adminRead, adminWrite, articleId, type IdContext } from "@/server/admin-route";
import { mediaService } from "@/server/media";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request, context: IdContext) { return adminRead(request, async () => mediaService().get(await articleId(context))); }
export async function PATCH(request: Request, context: IdContext) {
  return adminWrite(request, async (body, actor) => {
    const value = z.object({ expectedVersion: z.number().int().positive(), action: z.literal("restore").optional(), values: mediaDescriptionSchema.optional() }).strict().parse(body);
    const id = await articleId(context);
    return value.action ? mediaService().restore(id, value.expectedVersion, actor) : mediaService().update(id, value.expectedVersion, value.values, actor);
  });
}
export async function DELETE(request: Request, context: IdContext) {
  return adminWrite(request, async (body, actor) => mediaService().recycle(await articleId(context), z.object({ expectedVersion: z.number().int().positive() }).strict().parse(body).expectedVersion, actor));
}
