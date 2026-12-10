import { z } from "zod";
import { momentService } from "@/server/moments";
import { errorResponse } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const limit = params.has("limit") ? z.coerce.number().int().min(1).max(20).parse(params.get("limit")) : 6;
    return Response.json(momentService().listPublic(params.get("cursor") ?? "", limit), { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return errorResponse(error); }
}
