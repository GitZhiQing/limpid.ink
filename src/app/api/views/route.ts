import { ownerVisit } from "@/server/auth-page";
import { AppError } from "@/server/errors";
import { checkWriteOrigin, errorResponse, readJson } from "@/server/http";
import { recordView } from "@/server/visit-stats";

export const runtime = "nodejs";

// One process-wide budget for this single-instance blog. No visitor keys or extra database writes.
let second = 0, requests = 0;
export async function POST(request: Request) {
  try {
    checkWriteOrigin(request);
    const now = Math.floor(Date.now() / 1000);
    if (now !== second) { second = now; requests = 0; }
    if (++requests > 60) throw new AppError(429, "RATE_LIMITED", "请求过于频繁。", { retryAfter: 1 });
    const input = await readJson(request, 512);
    recordView(input, await ownerVisit() ? "owner" : "reader");
    // Missing, private, disabled and counted pages have the same response.
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  } catch (error) { return errorResponse(error); }
}
