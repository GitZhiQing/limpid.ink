import { createHash, createHmac, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { commentPage } from "@/lib/comments";
import { slugSchema } from "@/lib/content";
import { commentService } from "@/server/comments";
import { readConfig } from "@/server/config";
import { getDatabase } from "@/server/db";
import { checkWriteOrigin, errorResponse, json, readJson } from "@/server/http";
import { trustedClientIp } from "@/server/proxy-ip";
import { limitRequest } from "@/server/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ slug: string }> };

function digest(token: string) { return createHash("sha256").update(token).digest("hex"); }
async function visitor() {
  const jar = await cookies();
  const secure = readConfig().secureCookies;
  const name = secure ? "__Host-limpid-comments" : "limpid-comments";
  const value = jar.get(name)?.value;
  const token = value && /^[a-f0-9]{64}$/.test(value) ? value : null;
  return {
    token, hash: token ? digest(token) : null,
    remember: (key: string) => jar.set(name, key, { httpOnly: true, secure, sameSite: "lax", path: secure ? "/" : "/api/posts", maxAge: 365 * 86400 })
  };
}

export async function GET(request: Request, context: Context) {
  try {
    const slug = slugSchema.parse((await context.params).slug);
    const page = commentPage.parse(new URL(request.url).searchParams.get("page") ?? undefined);
    return json(commentService().list(slug, (await visitor()).hash, page));
  } catch (error) { return errorResponse(error); }
}

async function write(request: Request, context: Context) {
  try {
    checkWriteOrigin(request);
    const slug = slugSchema.parse((await context.params).slug);
    const ip = trustedClientIp(request.headers);
    const bucket = ip ? createHmac("sha256", readConfig().secret).update(ip).digest("hex") : "shared";
    const posting = request.method === "POST";
    limitRequest(getDatabase(), `comments:${request.method}:${bucket}`, ip ? (posting ? 8 : 30) : (posting ? 40 : 120), 60_000);
    const body = await readJson(request, 16 * 1024);
    const guest = await visitor();
    if (!posting) return json(commentService().setVisibility(slug, body, guest.hash));
    const token = guest.token ?? randomBytes(32).toString("hex");
    const result = commentService().create(slug, body, digest(token));
    guest.remember(token);
    return json(result, 201);
  } catch (error) { return errorResponse(error); }
}
export { write as POST, write as PATCH };
