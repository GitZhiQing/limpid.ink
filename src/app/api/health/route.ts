import { existsSync } from "node:fs";
import { buildInfo } from "@/server/build-info";
import { readConfig } from "@/server/config";
import { getDatabase } from "@/server/db";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET() {
  const release = buildInfo();
  try {
    if (!existsSync(readConfig().databasePath)) throw new Error();
    const context = getDatabase(); context.sqlite.prepare("SELECT 1 FROM __drizzle_migrations LIMIT 1").get();
    return Response.json({ status: "ok", ...release }, { headers: { "Cache-Control": "no-store" } });
  } catch { return Response.json({ status: "unavailable", ...release }, { status: 503, headers: { "Cache-Control": "no-store" } }); }
}
