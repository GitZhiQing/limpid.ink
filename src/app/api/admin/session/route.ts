import { requireAdmin } from "@/server/auth";
import { errorResponse, json } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const current = await requireAdmin(request.headers);
    return json({ user: { id: current.user.id, name: current.user.name }, expiresAt: current.session.expiresAt });
  } catch (error) {
    return errorResponse(error);
  }
}
