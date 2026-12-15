import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, ne, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { auditFiltersSchema, type AuditPage, type SessionList } from "@/lib/maintenance";
import { siteTimeZone } from "@/lib/date-format";
import { getDatabase, type DatabaseContext } from "./db";
import { adminOwner, auditLog, session, articles, articleRevisions, moments, media, categories, tags } from "./db/schema";
import { AppError, conflict, missing } from "./errors";

const backupTime = new Intl.DateTimeFormat("zh-CN", { timeZone: siteTimeZone, month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const allowedDetails = new Set(["revisionId", "number", "fromRevisionId", "toRevisionId", "files", "bytes", "code", "recoveryId", "sessionsRevoked", "version", "count", "repairId", "mode"]);
function publicDetails(raw: string): Record<string, string | number | boolean> {
  try { const values = JSON.parse(raw); if (!values || typeof values !== "object" || Array.isArray(values)) return {}; return Object.fromEntries(Object.entries(values).filter(([key, value]) => allowedDetails.has(key) && ["string", "number", "boolean"].includes(typeof value)).map(([key, value]) => [key, typeof value === "string" ? value.slice(0, 150) : value])) as Record<string, string | number | boolean>; }
  catch { return {}; }
}
// Sign-ins and session housekeeping: frequent, and not about content.
const authActions = sql`(${auditLog.action} LIKE 'auth.%' OR ${auditLog.action} LIKE 'session.%')`;
const clip = (value: string, length = 40) => { const line = value.replace(/\s+/g, " ").trim(); return line.length > length ? `${line.slice(0, length)}…` : line; };

export function maintenanceService(context: DatabaseContext = getDatabase()) {
  function owner(actor: string) { if (!context.db.select().from(adminOwner).where(eq(adminOwner.userId, actor)).get()) throw new AppError(403, "FORBIDDEN", "没有博客管理权限。"); }
  function log(actor: string, action: string, resource: string, details: Record<string, unknown> = {}) { context.db.insert(auditLog).values({ id: randomUUID(), actorId: actor, action, resourceId: resource, details: JSON.stringify(details), createdAt: new Date() }).run(); }
  /** Readable names for the resources on one page of the log, looked up in a few batched queries. */
  function subjects(rows: { action: string; resourceId: string }[]) {
    const ids = (prefix: string) => [...new Set(rows.filter(row => row.action.startsWith(prefix)).map(row => row.resourceId))];
    const names = new Map<string, string>();
    const articleIds = ids("article.");
    if (articleIds.length) for (const row of context.db.select({ id: articles.id, title: articleRevisions.title, slug: articles.draftSlug }).from(articles).leftJoin(articleRevisions, eq(articleRevisions.id, articles.draftRevisionId)).where(inArray(articles.id, articleIds)).all()) names.set(row.id, row.title?.trim() ? `《${clip(row.title, 30)}》` : `未命名草稿 /${row.slug}`);
    const momentIds = ids("moment.");
    if (momentIds.length) for (const row of context.db.select({ id: moments.id, text: moments.text }).from(moments).where(inArray(moments.id, momentIds)).all()) names.set(row.id, row.text.trim() ? `“${clip(row.text, 24)}”` : "空白小记");
    const mediaIds = ids("media.");
    if (mediaIds.length) for (const row of context.db.select({ id: media.id, name: media.originalName }).from(media).where(inArray(media.id, mediaIds)).all()) names.set(row.id, row.name);
    const categoryIds = ids("category."), tagIds = ids("tag.");
    if (categoryIds.length) for (const row of context.db.select({ id: categories.id, name: categories.name }).from(categories).where(inArray(categories.id, categoryIds)).all()) names.set(row.id, `分类「${row.name}」`);
    if (tagIds.length) for (const row of context.db.select({ id: tags.id, name: tags.name }).from(tags).where(inArray(tags.id, tagIds)).all()) names.set(row.id, `#${row.name}`);
    return (row: { action: string; resourceId: string }) => {
      if (row.action.startsWith("backup.")) {
        // Backup IDs carry their UTC creation time; show it in Beijing time like everything else.
        const match = /^backup-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})/.exec(row.resourceId);
        if (!match) return null;
        const at = new Date(Date.UTC(+match[1], +match[2] - 1, +match[3], +match[4], +match[5], +match[6]));
        const parts = Object.fromEntries(backupTime.formatToParts(at).map(part => [part.type, part.value]));
        return `${parts.month} 月 ${parts.day} 日 ${parts.hour}:${parts.minute} 的备份`;
      }
      if (row.action === "session.revoke") return row.resourceId === "other-sessions" ? "其他全部设备" : "一个设备";
      return names.get(row.resourceId) ?? null;
    };
  }
  function audits(input: unknown, actor: string): AuditPage {
    owner(actor); const filters = auditFiltersSchema.parse(input); const conditions: SQL[] = [];
    if (filters.kind === "content") conditions.push(sql`NOT ${authActions}`);
    if (filters.kind === "auth") conditions.push(authActions);
    if (filters.action) conditions.push(eq(auditLog.action, filters.action));
    if (filters.resource) conditions.push(sql`${auditLog.resourceId} LIKE ${`%${filters.resource.replace(/[\\%_]/g, "\\$&")}%`} ESCAPE '\\'`);
    if (filters.from) conditions.push(sql`${auditLog.createdAt} >= ${new Date(`${filters.from}T00:00:00+08:00`).getTime()}`);
    if (filters.to) conditions.push(sql`${auditLog.createdAt} < ${new Date(`${filters.to}T00:00:00+08:00`).getTime() + 86400000}`);
    if (filters.from && filters.to && filters.from > filters.to) throw new AppError(400, "INVALID_DATE_RANGE", "起始日期不能晚于结束日期。");
    return context.db.transaction(() => {
      const total = context.db.select({ n: sql<number>`count(*)` }).from(auditLog).where(and(...conditions)).get()!.n;
      const pages = Math.max(1, Math.ceil(total / 25)), page = Math.min(pages, filters.page);
      const rows = context.db.select().from(auditLog).where(and(...conditions)).orderBy(desc(auditLog.createdAt), desc(auditLog.id)).limit(25).offset((page - 1) * 25).all();
      const subjectOf = subjects(rows);
      const logins = context.db.select({ n: sql<number>`count(*)` }).from(auditLog).where(eq(auditLog.action, "auth.login")).get()!.n;
      return { items: rows.map(item => ({ ...item, subject: subjectOf(item), details: publicDetails(item.details), createdAt: item.createdAt.toISOString() })), total, page, pages, logins, actions: context.db.selectDistinct({ action: auditLog.action }).from(auditLog).orderBy(auditLog.action).all().map(item => item.action) };
    });
  }
  function sessions(actor: string, currentId: string): SessionList {
    owner(actor);
    const items = context.db.select({ id: session.id, createdAt: session.createdAt, updatedAt: session.updatedAt, expiresAt: session.expiresAt, ipAddress: session.ipAddress, userAgent: session.userAgent }).from(session).where(eq(session.userId, actor)).orderBy(desc(session.updatedAt), desc(session.id)).all();
    return { items: items.map(item => ({ ...item, createdAt: item.createdAt.toISOString(), updatedAt: item.updatedAt.toISOString(), expiresAt: item.expiresAt.toISOString(), ipAddress: item.ipAddress?.slice(0, 100) ?? null, userAgent: item.userAgent?.slice(0, 300) ?? null, current: item.id === currentId, expired: item.expiresAt.getTime() <= Date.now() })), currentId, total: items.length };
  }
  function revoke(input: unknown, actor: string, currentId: string) {
    const values = z.discriminatedUnion("scope", [z.object({ scope: z.literal("others"), confirm: z.literal(true) }).strict(), z.object({ scope: z.literal("one"), id: z.string().min(1).max(150), createdAt: z.iso.datetime(), confirm: z.literal(true) }).strict()]).parse(input);
    return context.db.transaction(() => {
      owner(actor); let count = 0;
      if (values.scope === "others") count = context.db.delete(session).where(and(eq(session.userId, actor), ne(session.id, currentId))).run().changes;
      else {
        if (values.id === currentId) throw conflict("当前设备请使用“退出登录”。");
        const before = context.db.select().from(session).where(and(eq(session.userId, actor), eq(session.id, values.id))).get();
        if (!before) throw missing("会话已退出或已撤销。");
        if (before.createdAt.toISOString() !== values.createdAt) throw conflict("会话记录已变化，请重新加载。");
        count = context.db.delete(session).where(eq(session.id, values.id)).run().changes;
      }
      log(actor, "session.revoke", values.scope === "others" ? "other-sessions" : values.id, { count });
      return { revoked: count, currentPreserved: true };
    }, { behavior: "immediate" });
  }
  return { audits, sessions, revoke };
}
