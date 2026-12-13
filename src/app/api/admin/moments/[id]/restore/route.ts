import { revalidatePath } from "next/cache";
import { z } from "zod";
import { adminWrite, articleId, type IdContext } from "@/server/admin-route";
import { momentService } from "@/server/moments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const input = z.object({ expectedVersion: z.number().int().positive() }).strict();

/** Back from the recycle bin. */
export async function POST(request: Request, context: IdContext) {
  return adminWrite(request, async (body, actor) => {
    const id = await articleId(context);
    const result = momentService().restore(id, input.parse(body).expectedVersion, actor);
    revalidatePath("/moments"); revalidatePath(`/moments/${id}`);
    return result;
  });
}
