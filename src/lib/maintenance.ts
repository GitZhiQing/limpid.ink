import { z } from "zod";

// `kind` narrows the log: "content" leaves out sign-ins and session housekeeping, "auth" keeps only them.
export const auditFiltersSchema = z.object({ page: z.coerce.number().int().min(1).max(100000).default(1), action: z.string().max(80).regex(/^[a-z0-9.-]*$/).default(""), resource: z.string().trim().max(100).default(""), from: z.iso.date().optional(), to: z.iso.date().optional(), kind: z.enum(["all", "content", "auth"]).default("all") }).strict();
export type AuditFilters = z.infer<typeof auditFiltersSchema>;
/** `subject` is what the entry is about, in words: an article title, an image file name, the start of a
 *  moment. Null when the resource has no readable name (sessions, checks) or no longer exists. */
export type AuditEntry = { id: string; action: string; resourceId: string; subject: string | null; actorId: string; details: Record<string, string | number | boolean>; createdAt: string };
export type AuditPage = { items: AuditEntry[]; page: number; pages: number; total: number; actions: string[]; logins: number };
/** Each backup's most recent verification, from the audit log, so the list remembers it across visits. */
export type BackupCheck = { at: string; ok: boolean };
/** The one-line status in the page heading. */
export type MaintenanceOverview = { lastCheck: { at: string; ok: boolean; code: string | null } | null; otherSessions: number; checks: Record<string, BackupCheck> };
export type AdminSession = { id: string; createdAt: string; updatedAt: string; expiresAt: string; ipAddress: string | null; userAgent: string | null; current: boolean; expired: boolean };
export type SessionList = { items: AdminSession[]; currentId: string; total: number };
export type IntegrityRun = { id: string; checkedAt: string; ok: boolean; code: string | null; report: unknown };
