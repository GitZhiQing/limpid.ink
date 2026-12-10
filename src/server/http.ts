import { ZodError } from "zod";
import { readConfig } from "./config";
import { AppError } from "./errors";

export function json(data: unknown, status = 200, extraHeaders: HeadersInit = {}) {
  return Response.json(data, { status, headers: { "Cache-Control": "private, no-store", ...extraHeaders } });
}

export function errorResponse(error: unknown) {
  if (error instanceof ZodError) {
    return json({ error: { code: "INVALID_INPUT", message: "输入不符合要求。", fields: error.issues.map(issue => ({ path: issue.path.join("."), message: issue.message })) } }, 400);
  }
  if (error instanceof AppError) {
    const retryAfter = error.status === 429 ? String(error.details?.retryAfter ?? 60) : undefined;
    return json({ error: { code: error.code, message: error.message, details: error.details } }, error.status, retryAfter ? { "Retry-After": retryAfter } : {});
  }
  let cause = error;
  let code = "";
  for (let depth = 0; depth < 4 && typeof cause === "object" && cause !== null; depth++) {
    if ("code" in cause) { code = String(cause.code); break; }
    cause = "cause" in cause ? cause.cause : null;
  }
  if (code.startsWith("SQLITE_CONSTRAINT")) {
    return json({ error: { code: "CONFLICT", message: "名称、地址或引用存在冲突，请检查后重试。" } }, 409);
  }
  if (code === "SQLITE_BUSY") return json({ error: { code: "DATABASE_BUSY", message: "数据库暂时繁忙，内容尚未保存，请重试。" } }, 503);
  console.error("[limpid] Request failed:", error instanceof Error ? error.name : "UnknownError");
  return json({ error: { code: "SERVER_ERROR", message: "服务暂时不可用，操作未确认成功。请保留当前内容并重试。" } }, 500);
}

export function checkWriteOrigin(request: Request, origin = readConfig().origin) {
  if (request.headers.get("origin") !== origin) throw new AppError(403, "INVALID_ORIGIN", "请求来源不被允许。");
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && !["same-origin", "none"].includes(fetchSite)) throw new AppError(403, "CROSS_SITE_REQUEST", "跨站写入请求已拒绝。");
}

export async function readJson(request: Request, maximum = 300 * 1024) {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    throw new AppError(400, "JSON_REQUIRED", "请使用 JSON 请求。");
  }
  const length = request.headers.get("content-length");
  if (length && Number(length) > maximum) throw new AppError(413, "BODY_TOO_LARGE", "请求内容超出允许大小。");
  if (!request.body) throw new AppError(400, "INVALID_JSON", "缺少请求内容。");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maximum) {
        await reader.cancel();
        throw new AppError(413, "BODY_TOO_LARGE", "请求内容超出允许大小。");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    throw new AppError(400, "INVALID_JSON", "请求内容不是有效的 JSON。");
  }
}
