import { createMomentSchema } from "@/lib/management";
import { adminRead, adminWrite } from "@/server/admin-route";
import { momentService } from "@/server/moments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  return adminRead(request, () => ({ items: momentService().listAdmin(new URL(request.url).searchParams.get("status") ?? "all") }));
}
export async function POST(request: Request) {
  return adminWrite(request, (body, actor) => {
    const { id, text, images } = createMomentSchema.parse(body);
    return momentService().create(id, text, actor, images);
  }, { status: 201 });
}
