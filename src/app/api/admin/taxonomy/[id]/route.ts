import { z } from "zod";
import { revalidatePath } from "next/cache";
import { adminRead, adminWrite, articleId, type IdContext } from "@/server/admin-route";
import { taxonomyService, taxonomyUsage } from "@/server/taxonomy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const refresh = () => { revalidatePath("/archive"); revalidatePath("/"); revalidatePath("/posts/[slug]", "page"); };

/** Which articles use this category or tag, or one merged into it (`?kind=category|tag`). */
export async function GET(request: Request, context: IdContext) {
  return adminRead(request, async () => ({ items: taxonomyUsage(z.enum(["category", "tag"]).parse(new URL(request.url).searchParams.get("kind")), await articleId(context)) }));
}
/** Rename or change the address (`{ kind, expectedVersion, name?, slug? }`); returns an undo token.
 *  `{ kind, expectedVersion, action: "unmerge" }` makes a merged item its own again. */
export async function PATCH(request: Request, context: IdContext) {
  return adminWrite(request, async (body, actor) => {
    const id = await articleId(context);
    const { action, ...input } = body as Record<string, unknown>;
    const result = action === "unmerge" ? taxonomyService().unmerge(id, input, actor) : taxonomyService().change(id, input, actor);
    refresh();
    return result;
  });
}
/** Delete one item nothing has used (`{ kind }`); returns an undo token. */
export async function DELETE(request: Request, context: IdContext) {
  return adminWrite(request, async (body, actor) => {
    const { kind } = z.object({ kind: z.enum(["category", "tag"]) }).passthrough().parse(body);
    const result = taxonomyService().remove({ kind, ids: [await articleId(context)] }, actor);
    refresh();
    return result;
  });
}
