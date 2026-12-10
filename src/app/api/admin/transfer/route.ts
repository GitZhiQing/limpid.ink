import { z } from "zod";
import { adminWrite } from "@/server/admin-route";
import { requireAdmin } from "@/server/auth";
import { contentTransferService } from "@/server/content-transfer";
import { checkWriteOrigin, errorResponse, json } from "@/server/http";
import { getDatabase } from "@/server/db";
import { limitRequest } from "@/server/rate-limit";
import { MAX_TRANSFER_BYTES, type ArchiveFiles } from "@/server/portable-archive";
import { AppError } from "@/server/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const globalTransfer = globalThis as typeof globalThis & { limpidContentTransferBusy?: boolean };
function reserve() { if (globalTransfer.limpidContentTransferBusy) throw new AppError(429, "TRANSFER_BUSY", "已有内容包正在处理，请等待完成后重试。"); globalTransfer.limpidContentTransferBusy = true; }
export async function GET(request: Request) {
  let reserved = false;
  try {
    const actor = await requireAdmin(request.headers), params = new URL(request.url).searchParams;
    const scope = z.enum(["published", "draft", "all"]).default("published").parse(params.get("scope") ?? undefined);
    const ids = z.array(z.uuid()).max(100).parse(params.getAll("id"));
    limitRequest(getDatabase(), `export:${actor.user.id}`, 10, 60000);
    reserve(); reserved = true;
    const result = await contentTransferService().exportContent(scope, ids, actor.user.id);
    return new Response(new Uint8Array(result.data), { headers: { "Content-Type": "application/gzip", "Content-Disposition": `attachment; filename="limpid-${scope}.tar.gz"`, "Content-Length": String(result.data.length), "Cache-Control": "private, no-store", "X-Export-Articles": String(result.articles), "X-Export-Images": String(result.images) } });
  } catch (error) { return errorResponse(error); }
  finally { if (reserved) globalTransfer.limpidContentTransferBusy = false; }
}
export async function POST(request: Request) {
  if (request.headers.get("content-type")?.startsWith("application/json")) return adminWrite(request, async (body, actor) => {
    const input = z.object({ id: z.uuid(), digest: z.string().regex(/^[a-f0-9]{64}$/), confirmDraftOnly: z.literal(true) }).strict().parse(body);
    reserve();
    try { return await contentTransferService().commit(input.id, input.digest, actor); }
    finally { globalTransfer.limpidContentTransferBusy = false; }
  });
  let reserved = false;
  try {
    checkWriteOrigin(request); const actor = await requireAdmin(request.headers);
    limitRequest(getDatabase(), `import:${actor.user.id}`, 10, 60000);
    reserve(); reserved = true;
    if (Number(request.headers.get("content-length")) > MAX_TRANSFER_BYTES) throw new AppError(413, "TRANSFER_TOO_LARGE", "单次导入最多128MiB。");
    if (!request.body) throw new AppError(400, "IMPORT_REQUIRED", "缺少导入文件。");
    const reader = request.body.getReader(), chunks: Uint8Array[] = []; let total = 0;
    try { for (;;) { const { done, value } = await reader.read(); if (done) break; total += value.byteLength; if (total > MAX_TRANSFER_BYTES) { await reader.cancel(); throw new AppError(413, "TRANSFER_TOO_LARGE", "单次导入最多128MiB。"); } chunks.push(value); } }
    finally { reader.releaseLock(); }
    const raw = Buffer.concat(chunks), type = request.headers.get("content-type") ?? "";
    if (type.startsWith("application/gzip") || type.startsWith("application/octet-stream")) return json(await contentTransferService().prepare(raw, actor.user.id));
    if (!type.startsWith("multipart/form-data")) throw new AppError(400, "IMPORT_FORMAT", "请上传 Markdown 与配图或导出的 tar.gz 包。");
    const form = await new Request(request.url, { method: "POST", headers: { "Content-Type": type }, body: new Uint8Array(raw) }).formData();
    const files: ArchiveFiles = new Map();
    for (const file of form.getAll("files")) {
      if (!(file instanceof File) || files.has(file.name)) throw new AppError(400, "IMPORT_FORMAT", "文件名重复或字段无效。"); files.set(file.name, Buffer.from(await file.arrayBuffer()));
    }
    if (files.size === 1 && /\.tar\.gz$/i.test([...files.keys()][0])) return json(await contentTransferService().prepare([...files.values()][0], actor.user.id));
    return json(await contentTransferService().prepare(files, actor.user.id));
  } catch (error) { return errorResponse(error); }
  finally { if (reserved) globalTransfer.limpidContentTransferBusy = false; }
}
