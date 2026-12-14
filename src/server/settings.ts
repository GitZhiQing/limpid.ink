import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { settingsSchema, defaultSettings, type SettingsData } from "@/lib/management";
import { getDatabase, type DatabaseContext } from "./db";
import { adminOwner, auditLog, siteSettings } from "./db/schema";
import { AppError, conflict } from "./errors";
import { validateMarkdown } from "./markdown";
import { z } from "zod";
import { documentMediaIds } from "./image-syntax";
import { setSettingsMedia } from "./media";

export function readSettings(context: DatabaseContext = getDatabase()): SettingsData {
  const stored = context.db.select().from(siteSettings).where(eq(siteSettings.singleton, 1)).get();
  if (!stored) return { values: { ...defaultSettings }, version: 0, updatedAt: null };
  // Settings saved by an older version: the pinned count is gone (every pinned article goes on the home
  // page) and the orders came later, so they take their defaults.
  const { homePinnedCount: _, ...saved } = JSON.parse(stored.value);
  const { homeOrder, homePinnedOrder, homePinnedIds } = defaultSettings;
  return { values: settingsSchema.parse({ homeOrder, homePinnedOrder, homePinnedIds, ...saved }), version: stored.version, updatedAt: stored.updatedAt.toISOString() };
}
export function saveSettings(input: unknown, expectedVersion: number, actorId: string, context = getDatabase()): SettingsData {
  const values = settingsSchema.parse(input);
  z.number().int().nonnegative().parse(expectedVersion);
  const ids = documentMediaIds(validateMarkdown(values.aboutMarkdown));
  context.db.transaction(tx => {
    if (!tx.select().from(adminOwner).where(eq(adminOwner.userId, actorId)).get()) throw new AppError(403, "FORBIDDEN", "没有站点管理权限。");
    const before = readSettings(context);
    if (before.version !== expectedVersion) throw conflict("设置已在另一个窗口更新。本地输入已保留，请重新加载后核对。", { currentVersion: before.version });
    const value = JSON.stringify(values);
    if (before.version && value === JSON.stringify(before.values)) return;
    const now = new Date();
    setSettingsMedia(context, ids);
    tx.insert(siteSettings).values({ singleton: 1, value, version: before.version + 1, updatedAt: now }).onConflictDoUpdate({ target: siteSettings.singleton, set: { value, version: before.version + 1, updatedAt: now } }).run();
    tx.insert(auditLog).values({ id: randomUUID(), actorId, action: "settings.save", resourceId: "site", details: JSON.stringify({ version: before.version + 1 }), createdAt: now }).run();
  }, { behavior: "immediate" });
  return readSettings(context);
}
