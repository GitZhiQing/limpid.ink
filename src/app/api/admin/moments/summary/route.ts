import { z } from "zod";
import { momentFilterSchema } from "@/lib/management";
import { adminRead } from "@/server/admin-route";
import { momentService } from "@/server/moments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const query = z.object({ filter: momentFilterSchema.default("all") });

/** Counts for the moments page: all, public, private, this month, and how many the filter matches. */
export async function GET(request: Request) {
  return adminRead(request, () => momentService().summary(query.parse({ filter: new URL(request.url).searchParams.get("filter") ?? undefined })));
}
