import { revalidatePath } from "next/cache";
import { z } from "zod";
import { adminRead, adminWrite, articleId, type IdContext } from "@/server/admin-route";
import { momentService } from "@/server/moments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const versioned = z.object({ expectedVersion: z.number().int().positive() }).strict();

export async function GET(request: Request, context: IdContext) {
  return adminRead(request, async () => momentService().get(await articleId(context)));
}
/** Change text, images, visibility or time; takes effect at once and carries an undo. */
export async function PATCH(request: Request, context: IdContext) {
  return adminWrite(request, async (body, actor) => {
    const id = await articleId(context);
    const result = momentService().update(id, body as never, actor);
    revalidatePath("/moments"); revalidatePath(`/moments/${id}`);
    return result;
  });
}
/** Move to the recycle bin; carries an undo. */
export async function DELETE(request: Request, context: IdContext) {
  return adminWrite(request, async (body, actor) => {
    const id = await articleId(context);
    const result = momentService().remove(id, versioned.parse(body).expectedVersion, actor);
    revalidatePath("/moments"); revalidatePath(`/moments/${id}`);
    return result;
  });
}
