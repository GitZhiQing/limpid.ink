import { z } from "zod";

export const backupIdSchema = z.string().regex(/^backup-\d{8}T\d{9}Z-[a-f0-9-]{36}$/);
export const recoveryIdSchema = z.string().regex(/^restore-[a-f0-9-]{36}$/);
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const bytes = z.number().int().nonnegative().max(100 * 1024 ** 3);
export const backupFileSchema = z.object({
  path: z.string().min(1).max(500),
  role: z.enum(["database", "media", "staging", "configuration", "application"]),
  bytes, sha256
}).strict();
export const inventorySchema = z.object({
  schemaHash: sha256,
  tables: z.array(z.object({ name: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/), rows: z.number().int().nonnegative(), sha256 }).strict()).max(100),
  publicPosts: z.number().int().nonnegative(), publicMoments: z.number().int().nonnegative(),
  media: z.number().int().nonnegative(), publicMedia: z.array(z.uuid()).max(100000),
  developmentOnly: z.boolean().nullable()
}).strict();
export const backupManifestSchema = z.object({
  format: z.literal("limpid-ink-backup"), formatVersion: z.literal(1),
  id: backupIdSchema, createdAt: z.iso.datetime(),
  mode: z.enum(["development", "production"]),
  application: z.object({ version: z.string().max(100), node: z.string().max(100), sqlite: z.string().max(100), lockHash: sha256, migrationsHash: sha256 }).strict(),
  settings: z.object({ origin: z.url(), mediaQuotaBytes: bytes }).strict(),
  inventory: inventorySchema,
  files: z.array(backupFileSchema).min(4).max(100000),
  warnings: z.array(z.string().max(500)).max(100),
  retention: z.object({ recent: z.literal(7), weekly: z.literal(4), monthly: z.literal(6), automaticDeletion: z.literal(false) }).strict()
}).strict();
export type BackupFile = z.infer<typeof backupFileSchema>;
export type DatabaseInventory = z.infer<typeof inventorySchema>;
export type BackupManifest = z.infer<typeof backupManifestSchema>;
export type BackupSummary = {
  id: string; createdAt: string | null; mode: "development" | "production";
  status: "complete" | "incomplete" | "invalid"; bytes: number; files: number;
  articles: number; revisions: number; media: number; warnings: string[];
};
export type BackupList = { items: BackupSummary[]; root: string; restoreRoot: string; mode: "development" | "production"; page: number; pages: number; total: number };
export type IntegrityReport = {
  checkedAt: string; database: "ok"; foreignKeys: "ok"; publicSnapshots: "ok";
  mediaFiles: number; originals: number; orphanFiles: number; failedMedia: number;
  warnings: string[]; inventory: DatabaseInventory;
};
export type VerificationResult = { id: string; manifestHash: string; files: number; bytes: number; report: IntegrityReport };
export type RecoveryResult = {
  id: string; backupId: string; root: string; databasePath: string; runtimeConfig: string;
  origin: string; mode: "development" | "production"; sessionsRevoked: number;
  report: IntegrityReport; isolated: true; authSecretRotated: true;
};
export type RetentionPlan = {
  policy: { recent: 7; weekly: 4; monthly: 6; automaticDeletion: false };
  keep: string[]; candidates: { id: string; bytes: number }[]; reclaimableBytes: number;
  protected: string[]; requiresConfirmation: true;
};
export type CutoverPlan = {
  recoveryId: string; previousDatabase: string; replacementDatabase: string;
  previousUploads: string; replacementUploads: string; previousConfig: string | null;
  configurationMode: "dotenv" | "environment";
  replacementConfig: string; mode: "development" | "production";
  performed: false; requiresConfirmation: true; steps: string[]; rollback: string[];
};

// Representatives use the site's Chinese calendar, not the server's local timezone.
// This function only proposes IDs. It has no filesystem access or deletion capability.
export function planBackupRetention(items: BackupSummary[]): RetentionPlan {
  const policy = { recent: 7, weekly: 4, monthly: 6, automaticDeletion: false } as const;
  const valid = items.filter(item => item.status === "complete" && item.createdAt && Number.isFinite(new Date(item.createdAt).getTime())).sort((a, b) => b.createdAt!.localeCompare(a.createdAt!) || b.id.localeCompare(a.id));
  const keep = new Set(valid.slice(0, policy.recent).map(item => item.id));
  const calendar = (date: string) => new Date(date).toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" });
  function representatives(key: (date: string) => string, maximum: number) {
    const seen = new Set<string>();
    for (const item of valid) { const bucket = key(item.createdAt!); if (seen.has(bucket)) continue; if (seen.size >= maximum) break; seen.add(bucket); keep.add(item.id); }
  }
  representatives(date => { const monday = new Date(`${calendar(date)}T00:00:00.000Z`); monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7); return monday.toISOString().slice(0, 10); }, policy.weekly);
  representatives(date => calendar(date).slice(0, 7), policy.monthly);
  const candidates = valid.filter(item => !keep.has(item.id)).map(item => ({ id: item.id, bytes: item.bytes }));
  return { policy, keep: [...keep], candidates, reclaimableBytes: candidates.reduce((sum, item) => sum + item.bytes, 0), protected: items.filter(item => item.status !== "complete" || !item.createdAt || !Number.isFinite(new Date(item.createdAt).getTime())).map(item => item.id), requiresConfirmation: true };
}
