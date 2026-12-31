import Database from "better-sqlite3";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { constants, existsSync, lstatSync } from "node:fs";
import { chmod, lstat, mkdir, open, readFile, readdir, rename, statfs } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { parse as parseEnvironment } from "dotenv";
import { backupIdSchema, backupManifestSchema, recoveryIdSchema, type BackupFile, type BackupList, type BackupManifest, type BackupSummary, type CutoverPlan, type DatabaseInventory, type IntegrityReport, type RecoveryResult, type VerificationResult } from "@/lib/backup";
import { readConfig, type AppConfig } from "./config";
import { applyMigrations, getDatabase, LEGACY_MIGRATIONS, LEGACY_V016_COUNT, openDatabase, openReadonlyDatabase, type DatabaseContext } from "./db";
import { adminOwner, auditLog, media } from "./db/schema";
import { AppError } from "./errors";
import { uploadsRoot, withMediaSnapshot } from "./media";

const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const policy = { recent: 7, weekly: 4, monthly: 6, automaticDeletion: false } as const;
const variantsSchema = z.array(z.object({ key: z.string().regex(/^(thumb|w\d+)$/), width: z.number().int().positive(), height: z.number().int().positive(), bytes: z.number().int().positive(), mime: z.literal("image/webp"), path: z.string() }).strict()).max(10);
const runtimeSchema = z.object({ APP_URL: z.url(), DATABASE_PATH: z.string().min(1), AUTH_SECRET: z.string().min(32), LIMPID_LOCAL_DEVELOPMENT: z.enum(["0", "1"]), MEDIA_QUOTA_BYTES: z.number().int().positive(), TRUST_PROXY: z.enum(["0", "1"]).optional(), PROXY_SECRET: z.string().min(32).max(256).optional() }).strict();
const fail = (code: string, message: string, status = 409) => new AppError(status, code, message);
const modeOf = (config: AppConfig) => config.localDevelopment ? "development" as const : "production" as const;
const quoteIdentifier = (value: string) => `"${value.replaceAll('"', '""')}"`;

function inside(root: string, target: string) {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}
function samePath(first: string, second: string) { return path.relative(path.resolve(first), path.resolve(second)) === ""; }
function portable(relative: string) {
  if (!relative || relative.length > 500 || /[\\:\x00-\x1f\x7f]/.test(relative) || relative.split("/").some(part => !part || part === "." || part === ".." || /[. ]$/.test(part) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(part))) {
    throw fail("UNSAFE_BACKUP_PATH", "备份包含不安全或不可移植的文件路径。", 400);
  }
}
// Check every existing ancestor, including junctions on Windows. Never follow a link into
// public/, another dataset, a personal directory, or an attacker-controlled destination.
function noLinks(filename: string) {
  let current = path.resolve(filename);
  for (;;) {
    if (existsSync(current) && lstatSync(current).isSymbolicLink()) throw fail("UNSAFE_BACKUP_PATH", "备份或恢复路径包含符号链接，操作已拒绝。", 400);
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
}
function child(root: string, relative: string) {
  portable(relative);
  const target = path.resolve(root, ...relative.split("/"));
  if (!inside(root, target)) throw fail("UNSAFE_BACKUP_PATH", "备份路径不能离开指定目录。", 400);
  noLinks(target);
  return target;
}
async function directory(filename: string) {
  noLinks(filename);
  await mkdir(filename, { recursive: true, mode: 0o700 });
  noLinks(filename);
  if (!(await lstat(filename)).isDirectory()) throw fail("INVALID_STORAGE", "备份或恢复位置不是目录。", 400);
}
async function writeExclusive(filename: string, data: string | Buffer) {
  await directory(path.dirname(filename));
  noLinks(filename);
  const handle = await open(filename, "wx", 0o600);
  try { await handle.writeFile(data); await handle.sync(); } finally { await handle.close(); }
}
async function boundedRead(filename: string, maximum = 32 * 1024 ** 2) {
  noLinks(filename);
  const info = await lstat(filename);
  if (!info.isFile() || info.size > maximum) throw fail("INVALID_BACKUP", "备份清单或配置文件无效。", 400);
  return readFile(filename);
}
async function filesUnder(root: string): Promise<string[]> {
  if (!existsSync(root)) return [];
  noLinks(root);
  if (!(await lstat(root)).isDirectory()) throw fail("INVALID_STORAGE", "媒体或备份存储位置不是目录。", 400);
  const result: string[] = [];
  async function walk(relative: string) {
    const entries = await readdir(relative ? child(root, relative) : root, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, "en"))) {
      const name = relative ? `${relative}/${entry.name}` : entry.name;
      portable(name);
      const target = child(root, name);
      if (entry.isSymbolicLink()) throw fail("UNSAFE_BACKUP_PATH", "存储目录包含符号链接，操作已拒绝。", 400);
      if (entry.isDirectory()) await walk(name);
      else if (entry.isFile() && (await lstat(target)).isFile()) result.push(name);
      else throw fail("INVALID_STORAGE", "存储目录包含非普通文件。", 400);
      if (result.length > 100000 || name.split("/").length > 12) throw fail("STORAGE_TOO_LARGE", "存储目录超出本版备份的文件数量或层级上限。", 413);
    }
  }
  await walk("");
  return result.sort();
}
function unchanged(before: { size: number; mtimeMs: number; ino: number; dev: number }, after: { size: number; mtimeMs: number; ino: number; dev: number }) {
  return before.size === after.size && before.mtimeMs === after.mtimeMs && before.ino === after.ino && before.dev === after.dev;
}
async function fingerprint(filename: string) {
  noLinks(filename);
  const before = await lstat(filename);
  if (!before.isFile()) throw fail("INVALID_STORAGE", "备份需要普通文件。", 400);
  const handle = await open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = await handle.stat();
    if (!unchanged(before, opened)) throw fail("STORAGE_CHANGED", "文件在校验过程中变化，请稍后重试。");
    const hash = createHash("sha256");
    for await (const chunk of handle.createReadStream({ autoClose: false })) hash.update(chunk);
    if (!unchanged(opened, await handle.stat()) || !unchanged(opened, await lstat(filename))) throw fail("STORAGE_CHANGED", "文件在校验过程中变化，请稍后重试。");
    return { bytes: opened.size, sha256: hash.digest("hex") };
  } finally { await handle.close(); }
}
async function copyChecked(source: string, target: string) {
  noLinks(source); noLinks(target);
  const before = await lstat(source);
  if (!before.isFile()) throw fail("INVALID_STORAGE", "复制来源不是普通文件。", 400);
  await directory(path.dirname(target));
  const input = await open(source, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  const output = await open(target, "wx", 0o600);
  try {
    const opened = await input.stat();
    if (!unchanged(before, opened)) throw fail("STORAGE_CHANGED", "文件在备份过程中变化，请稍后重试。");
    const hash = createHash("sha256");
    for await (const chunk of input.createReadStream({ autoClose: false })) { hash.update(chunk); await output.writeFile(chunk); }
    await output.sync();
    if (!unchanged(opened, await input.stat()) || !unchanged(opened, await lstat(source))) throw fail("STORAGE_CHANGED", "文件在备份过程中变化，请稍后重试。");
    const result = { bytes: opened.size, sha256: hash.digest("hex") };
    const copied = await fingerprint(target);
    if (copied.bytes !== result.bytes || copied.sha256 !== result.sha256) throw fail("BACKUP_CHECKSUM_FAILED", "复制后文件校验失败，不能使用此备份。");
    return result;
  } finally { await input.close(); await output.close(); }
}
async function availableSpace(root: string, bytes: number) {
  const info = await statfs(root);
  if (info.bavail * info.bsize < bytes + 10 * 1024 ** 2) throw fail("BACKUP_NO_SPACE", "可用磁盘空间不足，备份或恢复尚未成功。", 507);
}
function protectedRoot(root: string, context: Pick<DatabaseContext, "filename">, other?: string) {
  const absolute = path.resolve(root);
  const workspace = process.cwd();
  if (absolute === path.parse(absolute).root || absolute === path.resolve(workspace) || inside(absolute, context.filename) || inside(uploadsRoot(context), absolute) || (other && (inside(other, absolute) || inside(absolute, other)))) {
    throw fail("UNSAFE_BACKUP_ROOT", "备份与恢复必须使用独立目录，不能覆盖运行数据或互相嵌套。", 400);
  }
  const relative = path.relative(workspace, absolute).split(path.sep);
  // Inside the workspace, backups may never land in served, built, source-controlled or tooling folders.
  const reserved = new Set(["public", "node_modules", "src", "docs", "drizzle", "scripts", "tests", "deploy", "ops", ".git", ".workbuddy"]);
  if (!relative[0]?.startsWith("..") && relative.some(part => reserved.has(part) || part.startsWith(".next"))) throw fail("UNSAFE_BACKUP_ROOT", "备份与恢复不能写入公开目录、构建目录、源码或文档目录。", 400);
  noLinks(absolute);
  return absolute;
}
function normalizeSnapshot(filename: string) {
  const sqlite = new Database(filename, { fileMustExist: true });
  try { sqlite.pragma("wal_checkpoint(TRUNCATE)"); sqlite.pragma("journal_mode = DELETE"); }
  finally { sqlite.close(); }
}
/** Each table's column names, to tell which tables a migration reshaped. */
function tableColumns(context: DatabaseContext) {
  const names = context.sqlite.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[];
  return new Map(names.map(({ name }) => [name, (context.sqlite.pragma(`table_info(${quoteIdentifier(name)})`) as { name: string }[]).map(item => item.name).join(",")]));
}
function count(context: DatabaseContext, statement: string) { return (context.sqlite.prepare(statement).get() as { total: number }).total; }

export function databaseInventory(context: DatabaseContext): DatabaseInventory {
  return context.sqlite.transaction(() => {
    const checks = context.sqlite.pragma("integrity_check") as Record<string, string>[];
    if (checks.length !== 1 || Object.values(checks[0])[0] !== "ok") throw fail("DATABASE_INTEGRITY_FAILED", "SQLite 完整性检查失败，不能认定恢复成功。");
    if ((context.sqlite.pragma("foreign_key_check") as unknown[]).length) throw fail("DATABASE_REFERENCES_FAILED", "数据库存在无效外键引用，不能认定恢复成功。");
    const schema = context.sqlite.prepare("SELECT type, name, tbl_name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").all();
    const names = context.sqlite.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[];
    const tables = names.map(({ name }) => {
      const columns = context.sqlite.pragma(`table_info(${quoteIdentifier(name)})`) as { name: string }[];
      const hash = createHash("sha256"); let rows = 0;
      for (const row of context.sqlite.prepare(`SELECT * FROM ${quoteIdentifier(name)} ORDER BY ${columns.map(item => quoteIdentifier(item.name)).join(", ")}`).iterate()) { hash.update(JSON.stringify(row)); hash.update("\n"); rows++; }
      return { name, rows, sha256: hash.digest("hex") };
    });
    if (count(context, `SELECT count(*) AS total FROM articles a LEFT JOIN article_revisions d ON d.id = a.draft_revision_id AND d.article_id = a.id LEFT JOIN article_revisions p ON p.id = a.published_revision_id AND p.article_id = a.id WHERE d.id IS NULL OR (a.published_revision_id IS NOT NULL AND (p.id IS NULL OR a.first_published_at IS NULL OR a.public_updated_at IS NULL))`)) throw fail("PUBLIC_SNAPSHOT_INVALID", "文章草稿或公开版本指针异常。");
    // Merges and category order (migration 0009) and moments with a visibility (0010); a backup of an
    // older database has the shapes from before.
    const hasColumn = (table: string, column: string) => (context.sqlite.pragma(`table_info(${quoteIdentifier(table)})`) as { name: string }[]).some(item => item.name === column);
    const momentsVisible = hasColumn("moments", "visibility");
    if (!momentsVisible && count(context, "SELECT count(*) AS total FROM moments WHERE public_text IS NOT NULL AND published_at IS NULL")) throw fail("PUBLIC_SNAPSHOT_INVALID", "公开小记缺少发布时间。");
    if (momentsVisible && count(context, "SELECT count(*) AS total FROM moments WHERE visibility NOT IN ('public', 'private') OR posted_at IS NULL")) throw fail("PUBLIC_SNAPSHOT_INVALID", "小记的可见性或时间异常。");
    const publicMoment = momentsVisible ? "mo.visibility = 'public' AND mo.deleted_at IS NULL" : "mm.scope = 'public' AND mo.public_text IS NOT NULL";
    for (const table of ["categories", "tags"]) {
      if (hasColumn(table, "merged_into") && count(context, `SELECT count(*) AS total FROM ${table} m LEFT JOIN ${table} t ON t.id = m.merged_into WHERE m.merged_into IS NOT NULL AND (t.id IS NULL OR t.merged_into IS NOT NULL OR m.merged_into = m.id)`)) throw fail("TAXONOMY_MERGE_INVALID", "分类或标签的合并关系异常：目标不存在、指向自己或成链。");
    }
    if (hasColumn("categories", "position") && count(context, "SELECT count(*) AS total FROM (SELECT position FROM categories GROUP BY position HAVING count(*) > 1)")) throw fail("CATEGORY_ORDER_INVALID", "分类的排序位置有重复。");
    if (count(context, "SELECT count(*) AS total FROM media WHERE state <> 'ready' AND (EXISTS (SELECT 1 FROM revision_media WHERE media_id = media.id) OR EXISTS (SELECT 1 FROM moment_media WHERE media_id = media.id) OR EXISTS (SELECT 1 FROM settings_media WHERE media_id = media.id))")) throw fail("MEDIA_REFERENCE_INVALID", "内容引用了未就绪媒体，需先修复。");
    if (count(context, "SELECT count(*) AS total FROM site_settings s, json_each(s.value, '$.aboutEditor.draft.mediaIds') ref WHERE NOT EXISTS (SELECT 1 FROM media m WHERE m.id = ref.value AND m.state = 'ready')")) throw fail("MEDIA_REFERENCE_INVALID", "关于页草稿引用的图片未就绪，需先修复。");
    const owner = context.db.select().from(adminOwner).get();
    const publicMedia = context.sqlite.prepare(`SELECT m.id FROM media m WHERE m.state = 'ready' AND (EXISTS (SELECT 1 FROM revision_media rm JOIN articles a ON a.published_revision_id = rm.revision_id WHERE rm.media_id = m.id) OR EXISTS (SELECT 1 FROM moment_media mm JOIN moments mo ON mo.id = mm.moment_id WHERE mm.media_id = m.id AND ${publicMoment}) OR EXISTS (SELECT 1 FROM settings_media sm WHERE sm.media_id = m.id)) ORDER BY m.id`).all() as { id: string }[];
    return { schemaHash: digest(JSON.stringify(schema)), tables, publicPosts: count(context, "SELECT count(*) AS total FROM articles WHERE published_revision_id IS NOT NULL"), publicMoments: count(context, momentsVisible ? "SELECT count(*) AS total FROM moments WHERE visibility = 'public' AND deleted_at IS NULL" : "SELECT count(*) AS total FROM moments WHERE public_text IS NOT NULL"), media: count(context, "SELECT count(*) AS total FROM media"), publicMedia: publicMedia.map(item => item.id), developmentOnly: owner?.developmentOnly ?? null };
  }).deferred();
}

async function inspectDataset(context: DatabaseContext, storage = uploadsRoot(context)): Promise<IntegrityReport> {
  const inventory = databaseInventory(context);
  const rows = context.db.select().from(media).all();
  if (rows.some(row => row.state === "purging")) throw fail("STORAGE_BUSY", "有图片尚未清理完毕，请先在回收站重试清理。", 503);
  if (rows.some(row => !["processing", "ready", "failed", "recycled"].includes(row.state) || !["image/jpeg", "image/png", "image/webp"].includes(row.mime))) throw fail("MEDIA_RECORD_INVALID", "媒体格式或状态异常，不能认定完整备份成功。");
  if (context.sqlite.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name='media_repairs'").get() && (context.sqlite.prepare("SELECT count(*) AS n FROM media_repairs WHERE state='processing'").get() as { n: number }).n) throw fail("STORAGE_BUSY", "存在中断的媒体修复，请完成恢复后再生成完整备份。", 503);
  if (rows.some(row => row.state === "processing")) throw fail("STORAGE_BUSY", "存在未完成上传，不能生成一致的完整备份；请先检查媒体状态。", 503);
  const expected = new Set<string>(); let mediaFiles = 0, originals = 0;
  for (const row of rows.filter(item => item.state === "ready" || item.state === "recycled")) {
    const variants = variantsSchema.parse(JSON.parse(row.variants));
    if (!variants.some(item => item.key === "thumb") || !variants.some(item => /^w\d+$/.test(item.key))) throw fail("MEDIA_FILE_INVALID", "就绪图片缺少派生尺寸，需先修复。");
    const items = [{ path: row.originalPath, bytes: row.bytes, width: row.width, height: row.height, original: true }, ...variants.map(item => ({ ...item, original: false }))];
    for (const item of items) {
      if (!item.path.startsWith(`${row.id}/`) || !/^[a-f0-9-]{36}\/(?:g-[a-f0-9-]{36}\/)?(original\.(jpg|png|webp)|thumb\.webp|w\d+\.webp)$/.test(item.path) || expected.has(item.path)) throw fail("MEDIA_FILE_INVALID", "图片路径或派生记录异常。");
      expected.add(item.path);
      const filename = child(storage, item.path);
      if (!existsSync(filename)) throw fail("MEDIA_FILE_MISSING", "图片原图或派生文件缺失，不能认定备份或恢复成功。");
      const actual = await fingerprint(filename);
      if (actual.bytes !== item.bytes || (item.original && actual.sha256 !== row.hash)) throw fail("MEDIA_FILE_CORRUPT", "图片字节或原图哈希不一致，需先修复。");
      try {
        // libvips can cache open file handles on Windows. Decode bounded buffers instead,
        // so verification never locks a completed backup/recovery directory against rename.
        const image = await boundedRead(filename, item.original ? 10 * 1024 ** 2 : 32 * 1024 ** 2);
        const metadata = await sharp(image, { limitInputPixels: 40_000_000, failOn: "warning" }).metadata();
        const rotated = item.original && (metadata.orientation ?? 1) >= 5;
        const width = rotated ? metadata.height : metadata.width, height = rotated ? metadata.width : metadata.height;
        const format = item.original ? row.mime.replace("image/", "") : "webp";
        if (metadata.format !== format || width !== item.width || height !== item.height || (metadata.pages ?? 1) > 1) throw new Error("dimensions");
        await sharp(image, { limitInputPixels: 40_000_000, failOn: "warning" }).resize({ width: 8, height: 8, fit: "inside" }).timeout({ seconds: 10 }).raw().toBuffer();
      } catch { throw fail("MEDIA_FILE_CORRUPT", "图片不能完整解码或尺寸不匹配，需先修复。"); }
      mediaFiles++; if (item.original) originals++;
    }
    if (row.storedBytes < items.reduce((sum, item) => sum + item.bytes, 0)) throw fail("MEDIA_FILE_INVALID", "媒体额度记录小于当前文件清单，需检查。");
  }
  const actualFiles = await filesUnder(storage);
  const orphanFiles = actualFiles.filter(item => !expected.has(item)).length;
  const failedMedia = rows.filter(row => row.state === "failed").length;
  const warnings: string[] = [];
  if (failedMedia) warnings.push(`保留了 ${failedMedia} 条失败上传记录及其现存文件；此备份不表示这些上传已修复。`);
  if (orphanFiles) warnings.push(`保留了 ${orphanFiles} 个未登记或失败上传文件，不执行空间清理。`);
  return { checkedAt: new Date().toISOString(), database: "ok", foreignKeys: "ok", publicSnapshots: "ok", mediaFiles, originals, orphanFiles, failedMedia, warnings, inventory };
}

function validRole(file: BackupFile) {
  portable(file.path);
  const allowed = file.role === "database" ? file.path === "data/blog.sqlite" : file.role === "media" ? file.path.startsWith("data/uploads/") : file.role === "staging" ? /^data\/imports\/[a-f0-9-]{36}\/source\.tar\.gz$/.test(file.path) : file.role === "configuration" ? /^configuration\/(runtime\.json|\.env\.local|\.env\.development\.local)$/.test(file.path) : /^application\/(package\.json|package-lock\.json|next\.config\.ts|drizzle\/[a-zA-Z0-9_-]+\.sql|drizzle\/meta\/_journal\.json)$/.test(file.path);
  if (!allowed) throw fail("INVALID_BACKUP_MANIFEST", "文件角色与备份路径不一致。", 400);
}
function migrationsHash(files: BackupFile[]) {
  return digest(JSON.stringify(files.filter(item => item.path.startsWith("application/drizzle/")).sort((a, b) => a.path.localeCompare(b.path, "en")).map(item => [item.path, item.sha256])));
}
async function applicationFiles(workspace: string) {
  const sql = (await readdir(path.join(workspace, "drizzle"))).filter(name => /^[a-zA-Z0-9_-]+\.sql$/.test(name)).sort().map(name => `drizzle/${name}`);
  return ["package.json", "package-lock.json", "next.config.ts", ...sql, "drizzle/meta/_journal.json"];
}
async function compatibility(manifest: BackupManifest, bundle?: string) {
  const lock = await fingerprint(path.resolve("package-lock.json"));
  if (lock.sha256 !== manifest.application.lockHash) throw fail("BACKUP_INCOMPATIBLE", "当前锁文件与备份不匹配；请使用配套应用版本，不能直接恢复。");
  const files: BackupFile[] = [];
  for (const relative of (await applicationFiles(process.cwd())).filter(item => item.startsWith("drizzle/"))) files.push({ path: `application/${relative}`, role: "application", ...await fingerprint(child(process.cwd(), relative)) });
  const applied = manifest.inventory.tables.find(item => item.name === "__drizzle_migrations")?.rows ?? 0;
  const currentCount = files.filter(item => item.path.endsWith(".sql")).length;
  // A pre-migration backup of a v0.16.0 database (15 rows) or the v0.17.0 development chain (16
  // rows) carries the baseline files; restoring it adopts the baseline in the isolated copy.
  const legacyBaseline = (applied === LEGACY_V016_COUNT || applied === LEGACY_MIGRATIONS.length) && migrationsHash(files) === manifest.application.migrationsHash;
  if (applied > currentCount && !legacyBaseline) throw fail("BACKUP_INCOMPATIBLE", "备份数据库比当前应用更新，不能降级恢复。");
  if (migrationsHash(files) === manifest.application.migrationsHash) return legacyBaseline ? 1 : currentCount - applied;
  if (bundle) {
    const oldJournal = JSON.parse((await boundedRead(child(bundle, "application/drizzle/meta/_journal.json"))).toString("utf8"));
    const current = JSON.parse((await boundedRead(path.resolve("drizzle/meta/_journal.json"))).toString("utf8"));
    if (Array.isArray(oldJournal.entries) && oldJournal.entries.length > 0 && oldJournal.entries.length < current.entries.length && JSON.stringify(oldJournal.entries) === JSON.stringify(current.entries.slice(0, oldJournal.entries.length))) {
      const oldSql = manifest.files.filter(item => item.path.endsWith(".sql"));
      const expected = oldJournal.entries.map((item: { tag: string }) => `application/drizzle/${item.tag}.sql`).sort();
      if (JSON.stringify(oldSql.map(item => item.path).sort()) === JSON.stringify(expected) && oldSql.every(item => files.some(current => current.path === item.path && current.sha256 === item.sha256))) return current.entries.length - applied;
    }
  }
  throw fail("BACKUP_INCOMPATIBLE", "备份迁移不是当前已审查迁移的完整前缀；请使用配套版本。");
}
async function loadManifest(root: string) {
  const raw = await boundedRead(child(root, "manifest.json"));
  const checksum = (await boundedRead(child(root, "manifest.sha256"), 128)).toString("utf8").trim();
  if (!/^[a-f0-9]{64}$/.test(checksum) || digest(raw) !== checksum) throw fail("BACKUP_CHECKSUM_FAILED", "备份清单校验失败，不能使用此备份。");
  let manifest: BackupManifest;
  try { manifest = backupManifestSchema.parse(JSON.parse(raw.toString("utf8"))); }
  catch { throw fail("INVALID_BACKUP_MANIFEST", "备份清单格式无效。", 400); }
  const paths = new Set<string>();
  for (const file of manifest.files) { validRole(file); const key = file.path.toLowerCase(); if (paths.has(key)) throw fail("INVALID_BACKUP_MANIFEST", "备份清单存在重复或大小写冲突路径。", 400); paths.add(key); }
  for (const required of ["data/blog.sqlite", "configuration/runtime.json", "application/package.json", "application/package-lock.json", "application/drizzle/meta/_journal.json"]) if (!paths.has(required)) throw fail("INVALID_BACKUP_MANIFEST", "完整备份缺少数据库、有效配置或应用版本文件。", 400);
  if (manifest.application.lockHash !== manifest.files.find(item => item.path === "application/package-lock.json")?.sha256 || manifest.application.migrationsHash !== migrationsHash(manifest.files)) throw fail("INVALID_BACKUP_MANIFEST", "备份版本指纹不一致。", 400);
  return { manifest, checksum };
}
async function verifyDirectory(root: string, expectedId?: string): Promise<VerificationResult & { manifest: BackupManifest }> {
  const { manifest, checksum } = await loadManifest(root);
  if (expectedId && manifest.id !== expectedId) throw fail("INVALID_BACKUP_MANIFEST", "备份目录与清单 ID 不匹配。", 400);
  const actual = await filesUnder(root);
  const expected = [...manifest.files.map(item => item.path), "manifest.json", "manifest.sha256"].sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw fail("BACKUP_FILES_CHANGED", "备份含缺失文件或未列入清单的文件，校验未通过。");
  for (const file of manifest.files) { const found = await fingerprint(child(root, file.path)); if (found.bytes !== file.bytes || found.sha256 !== file.sha256) throw fail("BACKUP_CHECKSUM_FAILED", "备份文件大小或 SHA-256 校验失败。"); }
  const values = runtimeSchema.parse(JSON.parse((await boundedRead(child(root, "configuration/runtime.json"), 1024 ** 2)).toString("utf8")));
  if (values.APP_URL !== manifest.settings.origin || values.MEDIA_QUOTA_BYTES !== manifest.settings.mediaQuotaBytes || (values.LIMPID_LOCAL_DEVELOPMENT === "1") !== (manifest.mode === "development")) throw fail("INVALID_BACKUP_CONFIG", "有效配置与备份环境不一致。");
  const database = openReadonlyDatabase(child(root, "data/blog.sqlite"));
  let report: IntegrityReport;
  try { report = await inspectDataset(database); }
  finally { database.sqlite.close(); }
  if (JSON.stringify(report.inventory) !== JSON.stringify(manifest.inventory)) throw fail("BACKUP_DATABASE_CHANGED", "备份数据库内容、公开指针或账号环境与清单不一致。");
  if (manifest.inventory.developmentOnly !== null && manifest.inventory.developmentOnly !== (manifest.mode === "development")) throw fail("BACKUP_ENVIRONMENT_MISMATCH", "开发管理员不能恢复到正式模式。");
  return { id: manifest.id, manifestHash: checksum, files: manifest.files.length, bytes: manifest.files.reduce((sum, item) => sum + item.bytes, 0), report, manifest };
}
// Standalone recovery can bootstrap only from a fully verified bundle, even when .env and
// the source database are gone. Never load arbitrary environment keys from a backup file.
export async function readBackupConfiguration(sourceDirectory: string) {
  const root = path.resolve(sourceDirectory);
  await verifyDirectory(root);
  const values = runtimeSchema.parse(JSON.parse((await boundedRead(child(root, "configuration/runtime.json"), 1024 ** 2)).toString("utf8")));
  return readConfig({ ...values, MEDIA_QUOTA_BYTES: String(values.MEDIA_QUOTA_BYTES) });
}
function runtimeValues(config: AppConfig) {
  return { APP_URL: config.origin, DATABASE_PATH: config.databasePath, AUTH_SECRET: config.secret, LIMPID_LOCAL_DEVELOPMENT: config.localDevelopment ? "1" as const : "0" as const, MEDIA_QUOTA_BYTES: config.mediaQuotaBytes, TRUST_PROXY: config.trustProxy ? "1" : "0", ...(config.trustProxy ? { PROXY_SECRET: config.proxySecret } : {}) };
}
function summary(manifest: BackupManifest): BackupSummary {
  return { id: manifest.id, createdAt: manifest.createdAt, mode: manifest.mode, status: "complete", bytes: manifest.files.reduce((sum, item) => sum + item.bytes, 0), files: manifest.files.length, articles: manifest.inventory.tables.find(item => item.name === "articles")?.rows ?? 0, revisions: manifest.inventory.tables.find(item => item.name === "article_revisions")?.rows ?? 0, media: manifest.inventory.media, warnings: manifest.warnings };
}

export function backupService(context: DatabaseContext | null = getDatabase(), config = readConfig()) {
  if (context && !samePath(context.filename, config.databasePath)) throw fail("BACKUP_ENVIRONMENT_MISMATCH", "备份配置与当前数据库不匹配。", 400);
  // CLI restore/list/verify must work even when the source disk or database is gone.
  // A path descriptor is not a database connection, and never initializes an empty source.
  const sourceLocation = { filename: config.databasePath };
  const mode = modeOf(config);
  const root = protectedRoot(path.join(config.backupRoot, mode), sourceLocation);
  const restoreRoot = protectedRoot(config.restoreRoot, sourceLocation, root);
  function requireSource() { if (!context) throw fail("SOURCE_DATABASE_REQUIRED", "创建备份或检查当前数据需要存在的源数据库；恢复不需要源数据库。", 400); return context; }
  function authorize(actor?: string) { if (actor && !requireSource().db.select().from(adminOwner).where(eq(adminOwner.userId, actor)).get()) throw fail("FORBIDDEN", "没有备份管理权限。", 403); }
  function record(actor: string | undefined, action: string, resourceId: string, details: Record<string, unknown> = {}) {
    if (actor) requireSource().db.insert(auditLog).values({ id: randomUUID(), actorId: actor, action, resourceId, details: JSON.stringify(details), createdAt: new Date() }).run();
  }
  function backupPath(id: string) { return child(root, backupIdSchema.parse(id)); }
  async function create(actor?: string) {
    authorize(actor);
    const context = requireSource();
    return withMediaSnapshot(context, async () => {
      await directory(root);
      const id = `backup-${new Date().toISOString().replace(/[-:.]/g, "")}-${randomUUID()}`;
      const partial = child(root, `.${id}.partial`);
      await mkdir(partial, { mode: 0o700 });
      try {
        const mediaFiles = await filesUnder(uploadsRoot(context));
        const mediaBytes = (await Promise.all(mediaFiles.map(async name => (await lstat(child(uploadsRoot(context), name))).size))).reduce((sum, bytes) => sum + bytes, 0);
        await availableSpace(root, context.sqlite.pragma("page_count", { simple: true }) as number * (context.sqlite.pragma("page_size", { simple: true }) as number) + mediaBytes);
        await directory(child(partial, "data"));
        const databasePath = child(partial, "data/blog.sqlite");
        await context.sqlite.backup(databasePath);
        normalizeSnapshot(databasePath); await chmod(databasePath, 0o600);
        const snapshot = openReadonlyDatabase(databasePath);
        let report: IntegrityReport;
        try { report = await inspectDataset(snapshot, uploadsRoot(context)); }
        finally { snapshot.sqlite.close(); }
        const files: BackupFile[] = [{ path: "data/blog.sqlite", role: "database", ...await fingerprint(databasePath) }];
        // Ready originals and variants are immutable. Copy all remaining on-disk files too:
        // failed uploads, recycled media and orphans are preserved, never silently discarded.
        for (const relative of await filesUnder(uploadsRoot(context))) files.push({ path: `data/uploads/${relative}`, role: "media", ...await copyChecked(child(uploadsRoot(context), relative), child(partial, `data/uploads/${relative}`)) });
        const staging = path.join(path.dirname(context.filename), "imports");
        for (const relative of await filesUnder(staging)) files.push({ path: `data/imports/${relative}`, role: "staging", ...await copyChecked(child(staging, relative), child(partial, `data/imports/${relative}`)) });
        const runtime = "configuration/runtime.json";
        await writeExclusive(child(partial, runtime), JSON.stringify(runtimeValues(config), null, 2) + "\n");
        files.push({ path: runtime, role: "configuration", ...await fingerprint(child(partial, runtime)) });
        const env = config.localDevelopment ? ".env.development.local" : ".env.local";
        const configWarnings: string[] = [];
        if (existsSync(path.resolve(env))) {
          const saved = parseEnvironment(await boundedRead(path.resolve(env), 1024 ** 2));
          // Isolated tests and process overrides must not accidentally archive credentials
          // belonging to another dataset. runtime.json is always the effective authority.
          if (path.resolve(saved.DATABASE_PATH ?? "data/blog.sqlite") === config.databasePath && saved.AUTH_SECRET === config.secret) {
            files.push({ path: `configuration/${env}`, role: "configuration", ...await copyChecked(path.resolve(env), child(partial, `configuration/${env}`)) });
          } else configWarnings.push("磁盘配置与当前进程配置不同；只保存本数据集的有效配置，不复制另一环境的凭证。");
        }
        for (const relative of await applicationFiles(process.cwd())) files.push({ path: `application/${relative}`, role: "application", ...await copyChecked(child(process.cwd(), relative), child(partial, `application/${relative}`)) });
        const pkg = JSON.parse((await boundedRead(child(partial, "application/package.json"), 1024 ** 2)).toString("utf8")) as { version: string };
        const manifest = backupManifestSchema.parse({ format: "limpid-ink-backup", formatVersion: 1, id, createdAt: new Date().toISOString(), mode, application: { version: pkg.version, node: process.versions.node, sqlite: (context.sqlite.prepare("SELECT sqlite_version() AS version").get() as { version: string }).version, lockHash: files.find(item => item.path === "application/package-lock.json")!.sha256, migrationsHash: migrationsHash(files) }, settings: { origin: config.origin, mediaQuotaBytes: config.mediaQuotaBytes }, inventory: report.inventory, files: files.sort((a, b) => a.path.localeCompare(b.path, "en")), warnings: [...report.warnings, ...configWarnings, "备份含私人内容、账号及有效凭证；只在受保护磁盘保存。原图字节保留，可能含 EXIF。", "同盘副本不等于异地灾备；分层保留仅生成建议，不自动删除。"], retention: policy });
        const raw = JSON.stringify(manifest, null, 2) + "\n";
        await writeExclusive(child(partial, "manifest.json"), raw);
        await writeExclusive(child(partial, "manifest.sha256"), digest(raw) + "\n");
        const verified = await verifyDirectory(partial, id);
        const final = backupPath(id);
        if (existsSync(final)) throw fail("BACKUP_ALREADY_EXISTS", "备份目录已存在，不覆盖已有文件。");
        await rename(partial, final);
        let auditRecorded = Boolean(actor);
        try { record(actor, "backup.create", id, { files: verified.files, bytes: verified.bytes }); } catch { auditRecorded = false; }
        return { item: summary(manifest), verified: true as const, auditRecorded, root: final, verification: { id: verified.id, manifestHash: verified.manifestHash, files: verified.files, bytes: verified.bytes, report: verified.report } };
      } catch (error) {
        try { await writeExclusive(child(partial, "failure.json"), JSON.stringify({ id, failedAt: new Date().toISOString(), code: error instanceof AppError ? error.code : "BACKUP_FAILED", complete: false }) + "\n"); } catch { /* preserve the partial even if the disk is full */ }
        try { record(actor, "backup.failed", id, { code: error instanceof AppError ? error.code : "BACKUP_FAILED" }); } catch { /* never replace the original failure */ }
        if (error instanceof AppError) throw error;
        throw Object.assign(fail("BACKUP_FAILED", "完整备份失败；不完整目录已保留，运行数据未覆盖。请检查磁盘与文件状态。", 503), { cause: error });
      }
    });
  }
  async function* summaries() {
    if (!existsSync(root)) return;
    noLinks(root);
    const entries = await readdir(root, { withFileTypes: true });
    // IDs start with a sortable UTC timestamp. Stop at the first complete manifest for the UI.
    for (const entry of entries.sort((a, b) => b.name.localeCompare(a.name))) {
      const partial = /^\.(backup-.+)\.partial$/.test(entry.name);
      if (!partial && !backupIdSchema.safeParse(entry.name).success) continue;
      const invalid = (warning: string, status: "invalid" | "incomplete" = "invalid"): BackupSummary => ({
        id: entry.name, mode, status, createdAt: null, bytes: 0, files: 0, articles: 0, revisions: 0, media: 0, warnings: [warning]
      });
      if (!entry.isDirectory() || entry.isSymbolicLink()) { yield invalid("目录类型异常，未执行读取。"); continue; }
      if (partial) { yield invalid("未完成备份，保留供排查，不能恢复。", "incomplete"); continue; }
      try {
        const { manifest } = await loadManifest(child(root, entry.name));
        if (manifest.id !== entry.name || manifest.mode !== mode) throw new Error("identity");
        yield summary(manifest);
      } catch { yield invalid("清单无效或校验失败，不能恢复。"); }
    }
  }
  async function latestAt() {
    for await (const item of summaries()) if (item.status === "complete") return item.createdAt;
    return null;
  }
  async function allSummaries() {
    const items: BackupSummary[] = [];
    for await (const item of summaries()) items.push(item);
    return items.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? "") || b.id.localeCompare(a.id));
  }
  async function list(page = 1): Promise<BackupList> {
    const all = await allSummaries(); const pages = Math.max(1, Math.ceil(all.length / 20)); const current = Math.max(1, Math.min(pages, page));
    return { items: all.slice((current - 1) * 20, current * 20), root, restoreRoot, mode, page: current, pages, total: all.length };
  }
  async function verifyFrom(sourceDirectory: string, actor?: string): Promise<VerificationResult> {
    authorize(actor);
    const result = await verifyDirectory(protectedRoot(path.resolve(sourceDirectory), sourceLocation));
    const id = result.id;
    if (result.manifest.mode !== mode) throw fail("BACKUP_ENVIRONMENT_MISMATCH", "备份环境与当前环境不匹配。");
    const pendingMigrations = await compatibility(result.manifest, sourceDirectory);
    if (pendingMigrations) result.report.warnings.push(`恢复时将在新隔离副本应用 ${pendingMigrations} 个已审查迁移，原库与备份保持不变。`);
    try { record(actor, "backup.verify", id, { files: result.files }); }
    catch { result.report.warnings.push("备份校验已通过，但操作记录写入失败；请检查数据库状态。"); }
    const { manifest: _, ...verification } = result;
    return verification;
  }
  async function verify(id: string, actor?: string) {
    const result = await verifyFrom(backupPath(id), actor);
    if (result.id !== id) throw fail("INVALID_BACKUP_MANIFEST", "备份目录与清单 ID 不匹配。", 400);
    return result;
  }
  async function restoreFrom(sourceDirectory: string, actor?: string): Promise<RecoveryResult> {
    authorize(actor);
    const sourceRoot = protectedRoot(path.resolve(sourceDirectory), sourceLocation);
    if (inside(sourceRoot, restoreRoot) || inside(restoreRoot, sourceRoot)) throw fail("UNSAFE_BACKUP_ROOT", "恢复目录不能与来源备份重叠。", 400);
    const source = await verifyDirectory(sourceRoot);
    const id = source.id;
    if (source.manifest.mode !== mode) throw fail("BACKUP_ENVIRONMENT_MISMATCH", "开发与正式备份不能互相恢复。");
    const pendingMigrations = await compatibility(source.manifest, sourceRoot);
    await directory(restoreRoot); await availableSpace(restoreRoot, source.bytes);
    const recoveryId = `restore-${randomUUID()}`;
    const partial = child(restoreRoot, `.${recoveryId}.partial`), final = child(restoreRoot, recoveryId);
    await mkdir(partial, { mode: 0o700 });
    try {
      for (const file of source.manifest.files) { const found = await copyChecked(child(sourceRoot, file.path), child(partial, file.path)); if (found.sha256 !== file.sha256 || found.bytes !== file.bytes) throw fail("BACKUP_CHECKSUM_FAILED", "备份在恢复过程中变化，恢复未成功。"); }
      const { checksum } = await loadManifest(sourceRoot);
      if (checksum !== source.manifestHash) throw fail("BACKUP_CHECKSUM_FAILED", "备份清单在恢复过程中变化，恢复未成功。");
      const original = openReadonlyDatabase(child(partial, "data/blog.sqlite"));
      let sourceColumns: Map<string, string>;
      try {
        if (JSON.stringify(databaseInventory(original)) !== JSON.stringify(source.manifest.inventory)) throw fail("BACKUP_DATABASE_CHANGED", "隔离副本与备份数据库内容不一致。");
        sourceColumns = tableColumns(original);
      } finally { original.sqlite.close(); }
      // Revoke copied sessions only in the new dataset. Password hashes, owner, content,
      // historical revisions and public pointers remain unchanged. The source is untouched.
      const database = openDatabase(child(partial, "data/blog.sqlite"));
      let sessionsRevoked = 0;
      try {
        if (pendingMigrations) applyMigrations(database);
        database.sqlite.transaction(() => {
          sessionsRevoked = database.sqlite.prepare("DELETE FROM sessions").run().changes;
          database.sqlite.prepare("DELETE FROM verifications").run();
          database.sqlite.prepare("DELETE FROM rate_limits").run();
          if (actor) database.db.insert(auditLog).values({ id: randomUUID(), actorId: actor, action: "backup.restore-isolated", resourceId: id, details: JSON.stringify({ recoveryId, sessionsRevoked }), createdAt: new Date() }).run();
        }).immediate();
        database.sqlite.pragma("wal_checkpoint(TRUNCATE)"); database.sqlite.pragma("journal_mode = DELETE");
      } finally { database.sqlite.close(); }
      const databasePath = child(final, "data/blog.sqlite");
      const isolatedConfig = readConfig({ APP_URL: "http://127.0.0.1:3300", DATABASE_PATH: databasePath, AUTH_SECRET: randomBytes(48).toString("base64url"), LIMPID_LOCAL_DEVELOPMENT: config.localDevelopment ? "1" : "0", MEDIA_QUOTA_BYTES: String(source.manifest.settings.mediaQuotaBytes), BACKUP_ROOT: child(final, "backups"), RESTORE_ROOT: child(final, "restore-checks") });
      // dotenv interprets \\n and \\r inside double quotes. Windows backslashes must not
      // accidentally become newline/carriage-return characters in restored paths.
      const runtime = Object.entries(runtimeValues(isolatedConfig)).map(([key, value]) => `${key}=${JSON.stringify(key === "DATABASE_PATH" ? String(value).replaceAll("\\", "/") : String(value))}`).join("\n") + "\n";
      const roundTrip = readConfig(parseEnvironment(Buffer.from(runtime)));
      if (!samePath(roundTrip.databasePath, databasePath) || roundTrip.origin !== isolatedConfig.origin || roundTrip.secret !== isolatedConfig.secret || roundTrip.localDevelopment !== isolatedConfig.localDevelopment) throw fail("INVALID_RECOVERY_CONFIG", "隔离配置序列化后不能安全读取，恢复未成功。");
      await writeExclusive(child(partial, "runtime.env"), runtime);
      const checked = openReadonlyDatabase(child(partial, "data/blog.sqlite"));
      let report: IntegrityReport, restoredColumns: Map<string, string>;
      try { report = await inspectDataset(checked); restoredColumns = tableColumns(checked); }
      finally { checked.sqlite.close(); }
      const scrubbedTables = new Set(["sessions", "verifications", "rate_limits", "audit_log", "__drizzle_migrations"]);
      // Tables the applied migrations reshaped (columns added, dropped or rebuilt) cannot match byte for
      // byte; the public inventory below still has to. Every other table must be exactly as backed up.
      const reshaped = (name: string) => pendingMigrations > 0 && sourceColumns.get(name) !== restoredColumns.get(name);
      if ((!pendingMigrations && report.inventory.schemaHash !== source.report.inventory.schemaHash) || source.report.inventory.tables.filter(item => !scrubbedTables.has(item.name) && !reshaped(item.name)).some(item => !report.inventory.tables.some(current => current.name === item.name && current.rows === item.rows && current.sha256 === item.sha256))) throw fail("RESTORE_CONTENT_CHANGED", "隔离恢复改变了账号、内容或媒体记录，恢复未通过验证。");
      if (pendingMigrations) report.warnings.push(`已仅在隔离副本应用 ${pendingMigrations} 个迁移；原备份保留。`);
      if (report.inventory.publicPosts !== source.report.inventory.publicPosts || report.inventory.publicMoments !== source.report.inventory.publicMoments || JSON.stringify(report.inventory.publicMedia) !== JSON.stringify(source.report.inventory.publicMedia)) throw fail("PUBLIC_SNAPSHOT_INVALID", "隔离恢复改变了公开范围。");
      const result: RecoveryResult = { id: recoveryId, backupId: id, root: final, databasePath, runtimeConfig: child(final, "runtime.env"), origin: isolatedConfig.origin, mode, sessionsRevoked, report, isolated: true, authSecretRotated: true };
      await writeExclusive(child(partial, "source-manifest.json"), JSON.stringify(source.manifest, null, 2) + "\n");
      await writeExclusive(child(partial, "restore-report.json"), JSON.stringify({ ...result, sourceManifestHash: source.manifestHash, runtimeHash: (await fingerprint(child(partial, "runtime.env"))).sha256 }, null, 2) + "\n");
      if (existsSync(final)) throw fail("RECOVERY_ALREADY_EXISTS", "隔离恢复目录已存在，未覆盖。");
      await rename(partial, final);
      try { record(actor, "backup.restore-isolated", id, { recoveryId, sessionsRevoked }); }
      catch { result.report.warnings.push("隔离恢复已完成，但源库操作记录写入失败；请检查数据库状态。"); }
      return result;
    } catch (error) {
      try { await writeExclusive(child(partial, "failure.json"), JSON.stringify({ recoveryId, complete: false, code: error instanceof AppError ? error.code : "RESTORE_FAILED" }) + "\n"); } catch { /* retain partial; never clean it automatically */ }
      if (error instanceof AppError) throw error;
      throw fail("RESTORE_FAILED", "隔离恢复失败；不完整副本已保留，现有数据库、媒体和配置未覆盖。", 503);
    }
  }
  async function restore(id: string, actor?: string) {
    authorize(actor);
    const source = await loadManifest(backupPath(id));
    if (source.manifest.id !== id) throw fail("INVALID_BACKUP_MANIFEST", "备份目录与清单 ID 不匹配。", 400);
    return restoreFrom(backupPath(id), actor);
  }
  async function recovery(id: string) {
    const recoveryRoot = child(restoreRoot, recoveryIdSchema.parse(id));
    const parsed = JSON.parse((await boundedRead(child(recoveryRoot, "restore-report.json"))).toString("utf8")) as RecoveryResult & { sourceManifestHash: string; runtimeHash: string };
    if (parsed.id !== id || parsed.root !== recoveryRoot || parsed.databasePath !== child(recoveryRoot, "data/blog.sqlite") || parsed.runtimeConfig !== child(recoveryRoot, "runtime.env") || parsed.mode !== mode || parsed.isolated !== true || parsed.authSecretRotated !== true) throw fail("INVALID_RECOVERY", "隔离恢复记录不匹配，不能切换或启动。");
    if ((await fingerprint(parsed.runtimeConfig)).sha256 !== parsed.runtimeHash) throw fail("INVALID_RECOVERY", "隔离恢复配置已变化，需重新验证。");
    const savedEnvironment = parseEnvironment(await boundedRead(parsed.runtimeConfig, 1024 ** 2));
    let values: z.infer<typeof runtimeSchema>;
    try { values = runtimeSchema.parse({ ...savedEnvironment, MEDIA_QUOTA_BYTES: Number(savedEnvironment.MEDIA_QUOTA_BYTES) }); }
    catch { throw fail("INVALID_RECOVERY", "恢复预览配置含无效或未允许的环境项。"); }
    const runtimeConfig = readConfig({ ...savedEnvironment, NODE_ENV: "production" });
    if (!samePath(runtimeConfig.databasePath, parsed.databasePath) || runtimeConfig.origin !== parsed.origin || runtimeConfig.localDevelopment !== config.localDevelopment || !["127.0.0.1", "localhost", "[::1]"].includes(new URL(values.APP_URL).hostname)) throw fail("INVALID_RECOVERY", "恢复预览必须指向该隔离数据库并使用回环地址。");
    const original = backupManifestSchema.parse(JSON.parse((await boundedRead(child(recoveryRoot, "source-manifest.json"))).toString("utf8")));
    if (digest(JSON.stringify(original, null, 2) + "\n") !== parsed.sourceManifestHash || original.id !== parsed.backupId || original.mode !== mode) throw fail("INVALID_RECOVERY", "隔离恢复来源清单不匹配。");
    await compatibility(original, recoveryRoot);
    for (const file of original.files.filter(item => item.role === "media")) {
      const actual = await fingerprint(child(recoveryRoot, file.path));
      if (actual.bytes !== file.bytes || actual.sha256 !== file.sha256) throw fail("INVALID_RECOVERY", "恢复副本的媒体与来源备份不一致，不能启动或切换。");
    }
    const database = openReadonlyDatabase(parsed.databasePath);
    try { parsed.report = await inspectDataset(database); }
    finally { database.sqlite.close(); }
    if (parsed.report.inventory.developmentOnly !== null && parsed.report.inventory.developmentOnly !== config.localDevelopment) throw fail("BACKUP_ENVIRONMENT_MISMATCH", "恢复账号与运行环境不匹配。");
    return parsed;
  }
  async function plan(id: string): Promise<CutoverPlan> {
    const item = await recovery(id);
    const envFile = path.resolve(config.localDevelopment ? ".env.development.local" : ".env.local");
    let previousConfig: string | null = null;
    if (existsSync(envFile)) {
      const values = parseEnvironment(await boundedRead(envFile, 1024 ** 2));
      if (samePath(path.resolve(values.DATABASE_PATH ?? "data/blog.sqlite"), sourceLocation.filename) && (!values.AUTH_SECRET || values.AUTH_SECRET === config.secret)) previousConfig = envFile;
    }
    return { recoveryId: id, previousDatabase: sourceLocation.filename, replacementDatabase: item.databasePath, previousUploads: uploadsRoot(sourceLocation), replacementUploads: path.join(path.dirname(item.databasePath), "uploads"), previousConfig, configurationMode: previousConfig ? "dotenv" : "environment", replacementConfig: item.runtimeConfig, mode, performed: false, requiresConfirmation: true, steps: ["列明以上数据与配置路径、停机影响和会话撤销范围，获得明确切换同意。", "停止本项目应用并核实监听与子进程退出；不批量终止其他 Node.js 应用。", "对当前运行数据再做完整备份与校验，保留旧数据库、uploads 和原配置。", "检查隔离副本的真实登录、草稿/公开权限、媒体、路由与配套构建。", "审核并修改运行配置指向新的数据库目录；媒体随数据库目录一起切换，不部分覆盖文件。Docker Compose同时审核DATABASE_PATH与AUTH_SECRET_SOURCE，并保留旧密钥挂载；runtime.env仅为回环验证配置，公网APP_URL必须另行配置HTTPS。", "仅启动一个实例并验收；验收通过前保留全部旧数据与备份。"], rollback: ["若验收失败，先停止新实例并核实退出。", "恢复此前保存的原配置，指回旧数据库和其旁的 uploads；不将新旧数据库或媒体混合。", "启动原配套构建并重新验证登录、公开范围和媒体；新副本保留供诊断。"] };
  }
  async function exportTo(id: string, destination: string) {
    const source = await verifyDirectory(backupPath(id), id);
    const target = protectedRoot(path.resolve(destination), sourceLocation, root);
    if (inside(restoreRoot, target) || inside(target, restoreRoot) || existsSync(target)) throw fail("EXPORT_TARGET_EXISTS", "导出必须使用不与备份/恢复目录重叠的新目录，不覆盖已有文件。", 400);
    if (!existsSync(path.dirname(target))) throw fail("EXPORT_PARENT_REQUIRED", "请先确认并创建导出目标的父目录。", 400);
    await mkdir(target, { mode: 0o700 }); await availableSpace(target, source.bytes);
    for (const file of [...source.manifest.files, { path: "manifest.json" }, { path: "manifest.sha256" }]) await copyChecked(child(backupPath(id), file.path), child(target, file.path));
    const result = await verifyDirectory(target, id);
    return { root: target, id, files: result.files, manifestHash: result.manifestHash, verified: true };
  }
  async function check() { const source = requireSource(); return withMediaSnapshot(source, () => inspectDataset(source)); }
  return { create, latestAt, list, allSummaries, verify, verifyFrom, restore, restoreFrom, recovery, plan, exportTo, check, root, restoreRoot };
}
