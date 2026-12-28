import { adminRead, adminWrite } from "@/server/admin-route";
import { agentKeyService } from "@/server/agent-keys";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Key names, hints and creation times. The secret is never part of a read response. */
export async function GET(request: Request) {
  return adminRead(request, () => agentKeyService().list());
}

/** Create a named key. This is the only response that contains the secret. */
export async function POST(request: Request) {
  return adminWrite(request, (body, actor) => agentKeyService().create(body, actor), { status: 201 });
}
