import { z } from "zod";
import { requireAdmin } from "@/server/auth";
import { adminRead, adminWrite } from "@/server/admin-route";
import { getDatabase } from "@/server/db";
import { checkWriteOrigin, errorResponse, json } from "@/server/http";
import { mediaService } from "@/server/media";
import { limitRequest } from "@/server/rate-limit";
import { AppError } from "@/server/errors";
import { MAX_UPLOAD_BYTES } from "@/lib/media";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
let activeTransfers = 0;
export async function GET(request: Request) {
  return adminRead(request, () => {
    const parameters = new URL(request.url).searchParams;
    const page = parameters.has("page") ? z.coerce.number().int().positive().parse(parameters.get("page")) : 1;
    // `view` is all, unused or recycled; the older `recycled=1` still selects the recycle bin.
    const view = z.enum(["all", "unused", "recycled"]).catch("all").parse(parameters.get("view") ?? (parameters.get("recycled") === "1" ? "recycled" : "all"));
    return mediaService().list(page, view, parameters.get("q") ?? "");
  });
}
export async function DELETE(request: Request) {
  return adminWrite(request, (body, actor) => mediaService().recycleMany(body, actor));
}
export async function POST(request: Request) {
  let transferring = false;
  try {
    checkWriteOrigin(request);
    const actor = await requireAdmin(request.headers);
    limitRequest(getDatabase(), `upload:${actor.user.id}`, 30, 60_000);
    if (activeTransfers >= 2) throw new AppError(429, "UPLOAD_BUSY", "同时最多接收两张图片，请稍后再试。");
    activeTransfers++; transferring = true;
    const id = z.uuid().parse(request.headers.get("x-upload-id"));
    let name: string;
    try { name = decodeURIComponent(request.headers.get("x-file-name") ?? ""); } catch { throw new AppError(400, "INVALID_FILENAME", "文件名编码无效。"); }
    const size = Number(request.headers.get("content-length"));
    if (size > MAX_UPLOAD_BYTES) throw new AppError(413, "IMAGE_TOO_LARGE", "单张图片最多10MiB。");
    if (!request.body) throw new AppError(400, "IMAGE_REQUIRED", "缺少图片文件。");
    const reader = request.body.getReader(); const chunks: Uint8Array[] = []; let length = 0;
    try {
      while (true) { const part = await reader.read(); if (part.done) break; length += part.value.byteLength; if (length > MAX_UPLOAD_BYTES) { await reader.cancel(); throw new AppError(413, "IMAGE_TOO_LARGE", "单张图片最多10MiB。"); } chunks.push(part.value); }
    } finally { reader.releaseLock(); }
    const source = request.headers.get("x-upload-source") === "paste" ? "paste" : "file";
    const item = await mediaService().upload({ id, name, type: request.headers.get("content-type")?.split(";")[0] ?? "application/octet-stream", bytes: Buffer.concat(chunks), source }, actor.user.id);
    return json(item, 201);
  } catch (error) { return errorResponse(error); }
  finally { if (transferring) activeTransfers--; }
}
