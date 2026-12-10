import { z } from "zod";
import { adminRead, adminWrite, articleId, type IdContext } from "@/server/admin-route";
import { mediaService } from "@/server/media";
import { requireAdmin } from "@/server/auth";
import { getDatabase } from "@/server/db";
import { checkWriteOrigin, errorResponse, json } from "@/server/http";
import { limitRequest } from "@/server/rate-limit";
import { AppError } from "@/server/errors";
import { MAX_UPLOAD_BYTES } from "@/lib/media";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request, context: IdContext) { return adminRead(request, async actor => mediaService().inspect(await articleId(context), actor)); }
export async function POST(request: Request, context: IdContext) {
  if (request.headers.get("content-type")?.startsWith("application/json")) return adminWrite(request, async (body, actor) => {
    const input = z.object({ action: z.enum(["repair", "quarantine"]), expectedVersion: z.number().int().positive(), confirm: z.literal(true) }).strict().parse(body);
    const id = await articleId(context);
    return input.action === "quarantine" ? mediaService().quarantine(id, input.expectedVersion, actor) : mediaService().repair(id, input.expectedVersion, actor);
  });
  try {
    checkWriteOrigin(request); const actor = await requireAdmin(request.headers);
    limitRequest(getDatabase(), `repair:${actor.user.id}`, 10, 60000);
    if (request.headers.get("x-confirm-original-recovery") !== "true") throw new AppError(400, "CONFIRM_REQUIRED", "需要明确确认恢复原图字节。");
    const version = z.coerce.number().int().positive().parse(request.headers.get("x-expected-version"));
    if (Number(request.headers.get("content-length")) > MAX_UPLOAD_BYTES) throw new AppError(413, "IMAGE_TOO_LARGE", "单张原图最多10MiB。");
    if (!request.body) throw new AppError(400, "IMAGE_REQUIRED", "缺少原图。");
    const reader = request.body.getReader(), chunks: Uint8Array[] = []; let total = 0;
    try { for (;;) { const { done, value } = await reader.read(); if (done) break; total += value.byteLength; if (total > MAX_UPLOAD_BYTES) { await reader.cancel(); throw new AppError(413, "IMAGE_TOO_LARGE", "单张原图最多10MiB。"); } chunks.push(value); } }
    finally { reader.releaseLock(); }
    return json(await mediaService().repair(await articleId(context), version, actor.user.id, Buffer.concat(chunks)));
  } catch (error) { return errorResponse(error); }
}
