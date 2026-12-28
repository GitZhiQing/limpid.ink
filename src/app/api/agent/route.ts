import { readConfig } from "@/server/config";
import { agentService } from "@/server/agent";
import { errorResponse } from "@/server/http";
import { AppError } from "@/server/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function publicHeaders(response: Response) {
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Access-Control-Allow-Origin", "*");
  response.headers.set("X-Content-Type-Options", "nosniff");
  return response;
}

export async function GET(request: Request) {
  try {
    const result = agentService().read(new URL(request.url).searchParams, request.headers.get("authorization"), readConfig().origin);
    const response = result.kind === "markdown"
      ? new Response(result.text, { headers: { "Content-Type": "text/markdown; charset=utf-8" } })
      : Response.json(result.data);
    return publicHeaders(response);
  } catch (error) {
    const response = errorResponse(error);
    if (error instanceof AppError && error.code === "AGENT_KEY_REQUIRED") response.headers.set("WWW-Authenticate", 'Bearer realm="limpid-ink"');
    return publicHeaders(response);
  }
}

/** Browsers preflight a cross-origin GET that carries Authorization. No credentials or data are read. */
export function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: {
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET",
      "Access-Control-Allow-Headers": "Authorization",
      "Access-Control-Max-Age": "86400"
    }
  });
}
