import { randomUUID } from "node:crypto";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import path from "node:path";
import type { AppConfig } from "./config";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { type DatabaseContext } from "./db";
import { account, adminOwner, auditLog, session, user, verification } from "./db/schema";
import { AppError, conflict } from "./errors";

const credentials = z.object({
  email: z.email().transform(value => value.trim().toLowerCase()),
  password: z.string().min(12).max(128),
  name: z.string().trim().min(1).max(60).default("管理员")
});

const developmentCredentials = credentials.extend({
  password: z.string().min(6).max(128),
  name: z.string().trim().min(1).max(60).default("开发管理员")
});

async function createAdministrator(context: DatabaseContext, parsed: z.infer<typeof credentials>, developmentOnly: boolean) {
  // Use the authentication library's password implementation, never a home-grown algorithm.
  const hashed = await hashPassword(parsed.password);
  const id = randomUUID();
  const now = new Date();
  context.db.transaction(tx => {
    if (tx.select().from(adminOwner).get() || tx.select({ id: user.id }).from(user).get()) {
      throw conflict("博主账号已经创建，不会重复创建或覆盖。请直接登录。");
    }
    tx.insert(user).values({ id, name: parsed.name, email: parsed.email, emailVerified: true, createdAt: now, updatedAt: now }).run();
    tx.insert(account).values({
      id: randomUUID(), accountId: id, providerId: "credential", userId: id, password: hashed, createdAt: now, updatedAt: now
    }).run();
    tx.insert(adminOwner).values({ singleton: 1, userId: id, developmentOnly }).run();
    tx.insert(auditLog).values({ id: randomUUID(), actorId: id, action: developmentOnly ? "admin.initialize-development" : "admin.initialize", resourceId: id, createdAt: now }).run();
  }, { behavior: "immediate" });
  return id;
}

export async function initializeAdmin(context: DatabaseContext, input: z.input<typeof credentials>) {
  return createAdministrator(context, credentials.parse(input), false);
}

export function hasAdministrator(context: DatabaseContext) {
  return !!context.db.select({ userId: adminOwner.userId }).from(adminOwner).get();
}

/** First start: the first visitor of /admin creates the only owner. The immediate transaction in
 *  createAdministrator rejects every later attempt, so two simultaneous submissions yield one owner. */
export async function setupAdministrator(context: DatabaseContext, config: Pick<AppConfig, "localDevelopment">, input: Pick<z.input<typeof credentials>, "email" | "password">) {
  return createAdministrator(context, credentials.parse(input), config.localDevelopment);
}

export async function ensureDevelopmentAdmin(context: DatabaseContext, config: AppConfig, input: z.input<typeof developmentCredentials>) {
  if (!config.localDevelopment || path.relative(config.databasePath, context.filename) !== "") {
    throw new AppError(403, "DEVELOPMENT_ONLY", "仅能在已校验的本机开发数据库中创建开发账号。");
  }
  const parsed = developmentCredentials.parse(input);
  const existing = context.db.select({ id: user.id, email: user.email, developmentOnly: adminOwner.developmentOnly })
    .from(adminOwner).innerJoin(user, eq(adminOwner.userId, user.id)).get();
  if (existing) {
    const stored = context.db.select({ password: account.password }).from(account)
      .where(and(eq(account.userId, existing.id), eq(account.providerId, "credential"))).get();
    if (!existing.developmentOnly || existing.email !== parsed.email || !stored?.password || !await verifyPassword({ hash: stored.password, password: parsed.password })) {
      throw conflict("开发数据库已有不同账号或密码，未覆盖账号和内容。请核对本地开发配置。");
    }
    return { id: existing.id, created: false };
  }
  return { id: await createAdministrator(context, parsed, true), created: true };
}

export async function resetAdminPassword(context: DatabaseContext, input: Pick<z.input<typeof credentials>, "email" | "password">) {
  const parsed = credentials.parse(input);
  const hashed = await hashPassword(parsed.password);
  context.db.transaction(tx => {
    const owner = tx.select({ id: user.id, email: user.email }).from(adminOwner).innerJoin(user, eq(adminOwner.userId, user.id)).get();
    if (!owner || owner.email !== parsed.email) throw new AppError(404, "ADMIN_NOT_FOUND", "没有找到该管理员账号。");
    const result = tx.update(account).set({ password: hashed, updatedAt: new Date() }).where(and(eq(account.userId, owner.id), eq(account.providerId, "credential"))).run();
    if (result.changes !== 1) throw new AppError(500, "ACCOUNT_INCONSISTENT", "管理员凭证异常，未执行恢复。");
    tx.delete(session).where(eq(session.userId, owner.id)).run();
    // Only one owner exists; no public password-reset endpoint is exposed.
    tx.delete(verification).run();
    tx.insert(auditLog).values({ id: randomUUID(), actorId: owner.id, action: "admin.password-reset", resourceId: owner.id, createdAt: new Date() }).run();
  }, { behavior: "immediate" });
}
