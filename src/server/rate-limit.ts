import { eq, lt } from "drizzle-orm";
import { type DatabaseContext } from "./db";
import { rateLimits } from "./db/schema";
import { AppError } from "./errors";

export function limitRequest(context: DatabaseContext, key: string, maximum: number, windowMs: number, now = Date.now()) {
  context.db.transaction(tx => {
    const row = tx.select().from(rateLimits).where(eq(rateLimits.key, key)).get();
    if (!row || now - row.windowStart >= windowMs) {
      tx.insert(rateLimits).values({ key, windowStart: now, count: 1 }).onConflictDoUpdate({
        target: rateLimits.key,
        set: { windowStart: now, count: 1 }
      }).run();
    } else {
      if (row.count >= maximum) {
        throw new AppError(429, "RATE_LIMITED", "请求过于频繁，请稍后再试。", {
          retryAfter: Math.max(1, Math.ceil((row.windowStart + windowMs - now) / 1000))
        });
      }
      tx.update(rateLimits).set({ count: row.count + 1 }).where(eq(rateLimits.key, key)).run();
    }
    tx.delete(rateLimits).where(lt(rateLimits.windowStart, now - 24 * 60 * 60 * 1000)).run();
  }, { behavior: "immediate" });
}
