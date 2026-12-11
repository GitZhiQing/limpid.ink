import { z } from "zod";
import { revalidatePath } from "next/cache";
import { adminRead, adminWrite, articleId, type IdContext } from "@/server/admin-route";
import { changeTaxonomy, taxonomyUsage } from "@/server/taxonomy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const version = z.object({ kind: z.enum(["category", "tag"]), expectedVersion: z.number().int().positive() });
/** Which articles use this category or tag (`?kind=category|tag`). */
export async function GET(request: Request, context: IdContext) {
  return adminRead(request, async () => ({ items: taxonomyUsage(z.enum(["category", "tag"]).parse(new URL(request.url).searchParams.get("kind")), await articleId(context)) }));
}
export async function PATCH(request: Request, context: IdContext) {
  return adminWrite(request, async (body, actor) => {
    const parsed = version.extend({ name: z.string().trim().min(1).max(40) }).strict().parse(body);
    const result = changeTaxonomy(parsed.kind, await articleId(context), parsed.name, parsed.expectedVersion, actor);
    revalidatePath("/archive"); revalidatePath("/posts/[slug]", "page");
    return result;
  });
}
export async function DELETE(request: Request, context: IdContext) {
  return adminWrite(request, async (body, actor) => {
    const parsed = version.strict().parse(body);
    const result = changeTaxonomy(parsed.kind, await articleId(context), null, parsed.expectedVersion, actor);
    revalidatePath("/archive");
    return result;
  });
}
