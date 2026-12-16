import { revalidatePath } from "next/cache";
import { z } from "zod";
import { momentFilterSchema } from "@/lib/management";
import { adminRead, adminWrite } from "@/server/admin-route";
import { momentService } from "@/server/moments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const query = z.object({ cursor: z.string().max(200).default(""), limit: z.coerce.number().int().min(1).max(100).default(30), through: z.uuid().optional(), filter: momentFilterSchema.default("all") });

/** The admin timeline, newest first (?cursor= for the next page; ?through=<id> to reach that moment;
 *  ?filter=private|images to narrow it). */
export async function GET(request: Request) {
  return adminRead(request, () => {
    const params = new URL(request.url).searchParams;
    return momentService().listAdmin(query.parse({ cursor: params.get("cursor") ?? undefined, limit: params.get("limit") ?? undefined, through: params.get("through") ?? undefined, filter: params.get("filter") ?? undefined }));
  });
}
/** Post a moment now. The response carries an undo. */
export async function POST(request: Request) {
  return adminWrite(request, (body, actor) => {
    const result = momentService().create(body as never, actor);
    revalidatePath("/moments");
    return result;
  }, { status: 201 });
}
