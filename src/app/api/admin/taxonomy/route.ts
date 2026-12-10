import { adminRead, adminWrite } from "@/server/admin-route";
import { createTaxonomy, listTaxonomy, managedTaxonomy } from "@/server/taxonomy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) { return adminRead(request, () => new URL(request.url).searchParams.has("managed") ? managedTaxonomy() : listTaxonomy()); }
export async function POST(request: Request) { return adminWrite(request, (body, actor) => createTaxonomy(body, undefined, actor), { status: 201 }); }
