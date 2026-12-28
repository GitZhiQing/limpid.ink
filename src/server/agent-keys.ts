import { createHash, randomBytes, randomUUID } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { AGENT_KEY_PREFIX, type AgentKeyItem, type AgentKeyList, type CreatedAgentKey } from "@/lib/agent";
import { getDatabase, type DatabaseContext } from "./db";
import { adminOwner, agentKeys, auditLog } from "./db/schema";
import { AppError, missing } from "./errors";

const nameSchema = z.object({ name: z.string().trim().min(1, "请填写密钥名称。").max(60, "密钥名称最多 60 个字符。") }).strict();
const digest = (key: string) => createHash("sha256").update(key).digest("hex");

/* Agent Skills keys are random, high-entropy credentials, so a plain SHA-256 digest is enough to
   verify one without storing it. Creating returns the only plaintext copy; listing and revoking
   never reveal it. Authentication only reads this table: API requests stay read-only. */
export function agentKeyService(context: DatabaseContext = getDatabase()) {
  const db = context.db;
  function owner(actorId: string) {
    if (!db.select().from(adminOwner).where(eq(adminOwner.userId, actorId)).get()) throw new AppError(403, "FORBIDDEN", "没有站点管理权限。");
  }
  function log(actorId: string, action: "agent-key.create" | "agent-key.revoke", resourceId: string, details?: Record<string, unknown>) {
    db.insert(auditLog).values({ id: randomUUID(), actorId, action, resourceId, details: JSON.stringify(details ?? {}), createdAt: new Date() }).run();
  }
  const item = (row: typeof agentKeys.$inferSelect): AgentKeyItem => ({ id: row.id, name: row.name, hint: row.hint, createdAt: row.createdAt.toISOString() });

  function list(): AgentKeyList {
    return { items: db.select().from(agentKeys).orderBy(desc(agentKeys.createdAt), desc(agentKeys.id)).all().map(item) };
  }

  function create(input: unknown, actorId: string): CreatedAgentKey {
    const { name } = nameSchema.parse(input);
    const key = `${AGENT_KEY_PREFIX}${randomBytes(32).toString("base64url")}`;
    const row = {
      id: randomUUID(), name,
      hint: `${key.slice(0, AGENT_KEY_PREFIX.length + 6)}…${key.slice(-4)}`,
      hash: digest(key), createdAt: new Date()
    };
    db.transaction(() => {
      owner(actorId);
      db.insert(agentKeys).values(row).run();
      log(actorId, "agent-key.create", row.id, { name });
    }, { behavior: "immediate" });
    return { item: item(row), key };
  }

  function revoke(id: string, actorId: string) {
    const keyId = z.uuid().parse(id);
    db.transaction(() => {
      owner(actorId);
      const row = db.select({ id: agentKeys.id, name: agentKeys.name }).from(agentKeys).where(eq(agentKeys.id, keyId)).get();
      if (!row) throw missing("密钥不存在或已经撤销。");
      db.delete(agentKeys).where(eq(agentKeys.id, keyId)).run();
      log(actorId, "agent-key.revoke", keyId, { name: row.name });
    }, { behavior: "immediate" });
    return { id: keyId };
  }

  /** Whether an Authorization header carries a current key. A missing, malformed or revoked key is
      simply not accepted; the caller decides how to answer without saying which case it was. */
  function accepts(authorization: string | null) {
    if (!authorization) return false;
    const match = /^Bearer[ \t]+(\S+)$/i.exec(authorization.trim());
    if (!match || !match[1].startsWith(AGENT_KEY_PREFIX) || match[1].length > 200) return false;
    return !!db.select({ id: agentKeys.id }).from(agentKeys).where(eq(agentKeys.hash, digest(match[1]))).get();
  }

  return { list, create, revoke, accepts };
}
