import { saveMomentSchema } from "@/lib/management";
import { adminRead, adminWrite, articleId, type IdContext } from "@/server/admin-route";
import { momentService } from "@/server/moments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request, context: IdContext) {
  return adminRead(request, async () => momentService().get(await articleId(context)));
}
export async function PUT(request: Request, context: IdContext) {
  return adminWrite(request, async (body, actor) => {
    const { text, images, expectedVersion } = saveMomentSchema.parse(body);
    return momentService().save(await articleId(context), text, expectedVersion, actor, images);
  });
}
