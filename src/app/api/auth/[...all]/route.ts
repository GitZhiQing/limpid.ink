import { toNextJsHandler } from "better-auth/next-js";
import { getAuth, requireAdmin } from "@/server/auth";
import { getDatabase } from "@/server/db";
import { AppError } from "@/server/errors";
import { randomUUID } from "node:crypto";
import { auditLog } from "@/server/db/schema";
import { checkWriteOrigin, errorResponse, readJson } from "@/server/http";
import { limitRequest } from "@/server/rate-limit";
import { authenticatedProxyRequest, trustedClientIp } from "@/server/proxy-ip";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function privateResponse(response: Response) {
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export async function GET(request: Request) {
  try {
    const action = new URL(request.url).pathname.split("/api/auth/")[1];
    if (action !== "get-session") throw new AppError(404, "NOT_FOUND", "认证入口不存在。");
    return privateResponse(await toNextJsHandler(getAuth()).GET(request));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    checkWriteOrigin(request);
    const action = new URL(request.url).pathname.split("/api/auth/")[1];
    const allowed = ["sign-in/email", "sign-out", "revoke-sessions", "revoke-other-sessions"];
    if (!allowed.includes(action)) throw new AppError(403, "AUTH_ACTION_DISABLED", "此认证操作未开放。账号初始化和恢复须在服务器本地执行。");
    await readJson(request.clone(), 8 * 1024);
    let current: Awaited<ReturnType<typeof requireAdmin>> | null = null;
    if (action === "sign-in/email") {
      // A global persisted login throttle is sufficient for the single-owner first release.
      // Do not trust client-supplied X-Forwarded-For headers to manufacture a new limit key.
      limitRequest(getDatabase(), `auth:login:${trustedClientIp(request.headers) ?? "shared"}`, 10, 60 * 1000);
    } else {
      current = await requireAdmin(request.headers);
    }
    const response = await toNextJsHandler(getAuth()).POST(authenticatedProxyRequest(request));
    if (response.ok && current) {
      try { getDatabase().db.insert(auditLog).values({ id: randomUUID(), actorId: current.user.id, action: action === "sign-out" ? "auth.logout" : "session.revoke", resourceId: current.session.id, createdAt: new Date() }).run(); }
      catch { console.error("[limpid] Authentication audit write failed."); }
    }
    return privateResponse(response);
  } catch (error) {
    return errorResponse(error);
  }
}
