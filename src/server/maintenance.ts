import { randomUUID } from "node:crypto";
import { and, desc, eq, gt, inArray, ne, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { auditFiltersSchema, type AuditPage, type SessionList, type IntegrityRun, type MaintenanceOverview, type BackupCheck } from "@/lib/maintenance";
import { getDatabase, type DatabaseContext } from "./db";
import { adminOwner, auditLog, session, integrityRuns, articles, articleRevisions, moments, media, categories, tags } from "./db/schema";
import { AppError, conflict, missing } from "./errors";
import { backupService } from "./backups";
import { readConfig, type AppConfig } from "./config";

const allowedDetails = new Set(["revisionId", "number", "fromRevisionId", "toRevisionId", "files", "bytes", "code", "recoveryId", "sessionsRevoked", "version", "count", "repairId", "mode"]);
function publicDetails(raw: string): Record<string, string | number | boolean> {
  try { const values = JSON.parse(raw); if (!values || typeof values !== "object" || Array.isArray(values)) return {}; return Object.fromEntries(Object.entries(values).filter(([key, value]) => allowedDetails.has(key) && ["string", "number", "boolean"].includes(typeof value)).map(([key, value]) => [key, typeof value === "string" ? value.slice(0, 150) : value])) as Record<string, string | number | boolean>; }
  catch { return {}; }
}
// Sign-ins and session housekeeping: frequent, and not about content.
const authActions = sql`(${auditLog.action} LIKE 'auth.%' OR ${auditLog.action} LIKE 'session.%')`;
const clip = (value: string, length = 40) => { const line = value.replace(/\s+/g, " ").trim(); return line.length > length ? `${line.slice(0, length)}…` : line; };

export function maintenanceService(context: DatabaseContext = getDatabase(), config?: AppConfig) {
  function owner(actor: string) { if (!context.db.select().from(adminOwner).where(eq(adminOwner.userId, actor)).get()) throw new AppError(403, "FORBIDDEN", "没有维护管理权限。"); }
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
        const parts = Object.fromEntries(new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(at).map(part => [part.type, part.value]));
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
  /** The heading's one-line status and each backup's latest verification. Verification results come from
   *  the audit log (create and verify both record one), so they survive reloads; a failed verify records
   *  nothing, so a failure is only shown in the moment it happens. */
  function overview(actor: string, currentId: string): MaintenanceOverview {
    owner(actor);
    const latest = context.db.select().from(integrityRuns).orderBy(desc(integrityRuns.createdAt), desc(integrityRuns.id)).limit(1).get();
    const otherSessions = context.db.select({ n: sql<number>`count(*)` }).from(session).where(and(eq(session.userId, actor), ne(session.id, currentId), gt(session.expiresAt, new Date()))).get()!.n;
    const checks: Record<string, BackupCheck> = {};
    for (const row of context.db.select({ resourceId: auditLog.resourceId, createdAt: auditLog.createdAt }).from(auditLog).where(or(eq(auditLog.action, "backup.verify"), eq(auditLog.action, "backup.create"))).orderBy(desc(auditLog.createdAt)).all()) {
      checks[row.resourceId] ??= { at: row.createdAt.toISOString(), ok: true };
    }
    return { lastCheck: latest ? { at: latest.createdAt.toISOString(), ok: latest.ok, code: latest.code } : null, otherSessions, checks };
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
        if (values.id === currentId) throw conflict("当前会话请使用退出登录，不能在维护列表中撤销。");
        const before = context.db.select().from(session).where(and(eq(session.userId, actor), eq(session.id, values.id))).get();
        if (!before) throw missing("会话已退出或已撤销。");
        if (before.createdAt.toISOString() !== values.createdAt) throw conflict("会话记录已变化，请重新加载。");
        count = context.db.delete(session).where(eq(session.id, values.id)).run().changes;
      }
      log(actor, "session.revoke", values.scope === "others" ? "other-sessions" : values.id, { count });
      return { revoked: count, currentPreserved: true };
    }, { behavior: "immediate" });
  }
  async function check(actor: string) {
    owner(actor); const id = randomUUID(), createdAt = new Date();
    try {
      const report = await backupService(context, config ?? readConfig()).check();
      context.db.transaction(tx => { tx.insert(integrityRuns).values({ id, actorId: actor, ok: true, report: JSON.stringify(report), createdAt }).run(); log(actor, "maintenance.check", id); }, { behavior: "immediate" });
      return report;
    } catch (error) {
      const code = error instanceof AppError ? error.code : "CHECK_FAILED";
      console.error("[limpid] Maintenance check:", error instanceof Error ? error.name : "UnknownError", code);
      try { context.db.transaction(tx => { tx.insert(integrityRuns).values({ id, actorId: actor, ok: false, code, report: "{}", createdAt }).onConflictDoNothing().run(); log(actor, "maintenance.check-failed", id, { code }); }, { behavior: "immediate" }); } catch { /* preserve original failure, never report fake success */ }
      throw error;
    }
  }
  function checks(actor: string): IntegrityRun[] {
    owner(actor); return context.db.select().from(integrityRuns).orderBy(desc(integrityRuns.createdAt), desc(integrityRuns.id)).limit(10).all().map(item => ({ id: item.id, checkedAt: item.createdAt.toISOString(), ok: item.ok, code: item.code, report: JSON.parse(item.report) }));
  }
  return { audits, overview, sessions, revoke, check, checks };
}
