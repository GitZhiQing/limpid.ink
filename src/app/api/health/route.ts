import { existsSync } from "node:fs";
import { readConfig } from "@/server/config";
import { getDatabase } from "@/server/db";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET() {
  try {
    if (!existsSync(readConfig().databasePath)) throw new Error();
    const context = getDatabase(); context.sqlite.prepare("SELECT 1 FROM __drizzle_migrations LIMIT 1").get();
    return Response.json({ status: "ok" }, { headers: { "Cache-Control": "no-store" } });
  } catch { return Response.json({ status: "unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } }); }
}
