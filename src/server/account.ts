import { randomUUID } from "node:crypto";
import { and, eq, ne } from "drizzle-orm";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { accountChangeSchema, type AccountData } from "@/lib/account";
import { getDatabase, type DatabaseContext } from "./db";
import { account, adminOwner, auditLog, session, user, verification } from "./db/schema";
import { AppError } from "./errors";

/** The signed-in owner changes their own login email or password. Both require the current
 *  password, keep the current session and sign every other device out. */
export function accountService(context: DatabaseContext = getDatabase()) {
  function owner(actorId: string) {
    const row = context.db.select({ email: user.email }).from(adminOwner).innerJoin(user, eq(adminOwner.userId, user.id)).where(eq(adminOwner.userId, actorId)).get();
    if (!row) throw new AppError(403, "FORBIDDEN", "没有账号管理权限。");
    return row;
  }
  function read(actorId: string): AccountData { return { email: owner(actorId).email }; }
  async function change(input: unknown, actorId: string, currentSessionId: string): Promise<AccountData> {
    const parsed = accountChangeSchema.parse(input);
    const current = owner(actorId);
    const credential = and(eq(account.userId, actorId), eq(account.providerId, "credential"));
    const stored = context.db.select({ password: account.password }).from(account).where(credential).get();
    if (!stored?.password || !await verifyPassword({ hash: stored.password, password: parsed.currentPassword })) {
      throw new AppError(403, "WRONG_PASSWORD", "当前密码不正确，账号未修改。");
    }
    const email = parsed.action === "email" ? parsed.email.trim().toLowerCase() : null;
    if (email !== null && email === current.email) throw new AppError(400, "EMAIL_UNCHANGED", "新邮箱与当前邮箱相同。");
    const hashed = parsed.action === "password" ? await hashPassword(parsed.password) : null;
    const now = new Date();
    let revoked = 0;
    context.db.transaction(tx => {
      if (email !== null) tx.update(user).set({ email, emailVerified: true, updatedAt: now }).where(eq(user.id, actorId)).run();
      if (hashed !== null) {
        if (tx.update(account).set({ password: hashed, updatedAt: now }).where(credential).run().changes !== 1) throw new AppError(500, "ACCOUNT_INCONSISTENT", "账号凭证异常，未修改密码。");
        tx.delete(verification).run();
      }
      revoked = tx.delete(session).where(and(eq(session.userId, actorId), ne(session.id, currentSessionId))).run().changes;
      tx.insert(auditLog).values({ id: randomUUID(), actorId, action: email !== null ? "admin.email-change" : "admin.password-change", resourceId: actorId, details: JSON.stringify({ sessionsRevoked: revoked }), createdAt: now }).run();
    }, { behavior: "immediate" });
    return { ...read(actorId), otherSessionsRevoked: revoked };
  }
  return { read, change };
}
