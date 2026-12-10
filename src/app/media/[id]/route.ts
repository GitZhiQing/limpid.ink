import { z } from "zod";
import { requireAdmin } from "@/server/auth";
import { getDatabase } from "@/server/db";
import { isMediaPublic, mediaService } from "@/server/media";
import { AppError, missing } from "@/server/errors";
import { errorResponse } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
async function serve(request: Request, context: { params: Promise<{ id: string }> }, head: boolean) {
  try {
    const parsed = z.uuid().safeParse((await context.params).id);
    if (!parsed.success) throw missing();
    const id = parsed.data;
    if (!isMediaPublic(getDatabase(), id)) {
      try { await requireAdmin(request.headers); } catch (error) { if (error instanceof AppError && [401,403].includes(error.status)) throw missing(); throw error; }
    }
    const file = await mediaService().file(id, new URL(request.url).searchParams.get("variant") ?? "original");
    return new Response(head ? null : new Uint8Array(file.data), { headers: { "Content-Type": file.mime, "Content-Length": String(file.bytes), "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "same-origin" } });
  } catch (error) { return errorResponse(error); }
}
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) { return serve(request, context, false); }
export async function HEAD(request: Request, context: { params: Promise<{ id: string }> }) { return serve(request, context, true); }
