import { revalidatePath } from "next/cache";
import { z } from "zod";
import { adminRead, adminWrite } from "@/server/admin-route";
import { listTaxonomy, taxonomyOverview, taxonomyService } from "@/server/taxonomy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const refresh = () => { revalidatePath("/archive"); revalidatePath("/"); revalidatePath("/posts/[slug]", "page"); };

/** `?full=1`: every category and tag with counts, merges and match keys (the admin's own lists);
 *  otherwise just the live items an editor offers. */
export async function GET(request: Request) {
  return adminRead(request, () => new URL(request.url).searchParams.has("full") ? taxonomyOverview() : listTaxonomy());
}

/** One action per request:
 *  - `{ kind, name, slug? }` creates (the address is made from the name when left out; a name that is
 *    really the same as an existing item returns that item, with `existing: true`);
 *  - `{ action: "order", ids }` sets the order of categories;
 *  - `{ action: "merge", kind, ids, into }` merges;
 *  - `{ action: "delete", kind, ids }` deletes items nothing has used.
 *  Order, merge and delete return an undo token. */
export async function POST(request: Request) {
  return adminWrite(request, (body, actor) => {
    const { action, ...input } = z.object({ action: z.enum(["order", "merge", "delete"]).optional() }).passthrough().parse(body);
    const service = taxonomyService();
    if (!action) return service.create(input, actor);
    const result = action === "order" ? service.order(input, actor) : action === "merge" ? service.merge(input, actor) : service.remove(input, actor);
    refresh();
    return result;
  });
}
