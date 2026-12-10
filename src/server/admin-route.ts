import { z } from "zod";
import { requireAdmin } from "./auth";
import { getDatabase } from "./db";
import { checkWriteOrigin, errorResponse, json, readJson } from "./http";
import { limitRequest } from "./rate-limit";

export type IdContext = { params: Promise<{ id: string }> };
export async function articleId(context: IdContext) { return z.uuid().parse((await context.params).id); }

export async function adminRead(request: Request, action: (actorId: string, sessionId: string) => unknown | Promise<unknown>) {
  try {
    const current = await requireAdmin(request.headers);
    return json(await action(current.user.id, current.session.id));
  } catch (error) { return errorResponse(error); }
}

export async function adminWrite(request: Request, action: (body: unknown, actorId: string, sessionId: string) => unknown | Promise<unknown>, options: { status?: number; preview?: boolean } = {}) {
  try {
    checkWriteOrigin(request);
    const current = await requireAdmin(request.headers);
    limitRequest(getDatabase(), `${options.preview ? "preview" : "write"}:${current.user.id}`, options.preview ? 120 : 180, 60 * 1000);
    const body = await readJson(request);
    return json(await action(body, current.user.id, current.session.id), options.status ?? 200);
  } catch (error) { return errorResponse(error); }
}
