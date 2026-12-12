import { revalidatePath } from "next/cache";
import { adminWrite, articleId, type IdContext } from "@/server/admin-route";
import { undoService } from "@/server/undo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Reverse a recent action (its token came back with the action's response). Public pages it touched
// are refreshed only after the undo has committed.
export async function POST(request: Request, context: IdContext) {
  return adminWrite(request, async (_body, actorId) => {
    const result = undoService().apply(await articleId(context), actorId);
    for (const path of result.paths) revalidatePath(path);
    return result;
  });
}
