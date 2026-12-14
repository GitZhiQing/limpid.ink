/// <reference types="vitest/globals" />
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { parse as parseEnvironment } from "dotenv";
import { scratch } from "./support/scratch";
import { backupService, databaseInventory, readBackupConfiguration } from "../src/server/backups";
import { openDatabase, openReadonlyDatabase, applyMigrations, type DatabaseContext } from "../src/server/db";
import { readConfig, type AppConfig } from "../src/server/config";
import { initializeAdmin } from "../src/server/admin-account";
import { createAuthentication, requireAdmin } from "../src/server/auth";
import { articleService } from "../src/server/articles";
import { momentService } from "../src/server/moments";
import { isMediaPublic, mediaService, uploadsRoot, withMediaSnapshot } from "../src/server/media";
import { draftValues } from "../src/lib/content";
import { planBackupRetention, type BackupManifest } from "../src/lib/backup";
import { type MediaInfo } from "../src/lib/media";

const hash = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const password = randomBytes(24).toString("base64url"), email = `owner-${randomUUID()}@example.test`;
let root: string, context: DatabaseContext, config: AppConfig, actor: string, cookie: string;
let service: ReturnType<typeof backupService>, backup: Awaited<ReturnType<ReturnType<typeof backupService>["create"]>>;
let first: MediaInfo, second: MediaInfo, recycled: MediaInfo, failedId: string, publicId: string, publicRevision: string, withdrawnId: string;
let original: Buffer, portrait: Buffer;

beforeAll(async () => {
  root = scratch("backup-tests");
  context = openDatabase(path.join(root, "source", "blog.sqlite")); applyMigrations(context);
  config = readConfig({ APP_URL: "http://127.0.0.1:3000", DATABASE_PATH: context.filename, AUTH_SECRET: randomBytes(48).toString("base64url"), BACKUP_ROOT: path.join(root, "backups"), RESTORE_ROOT: path.join(root, "restores") });
  actor = await initializeAdmin(context, { email, password });
  const auth = createAuthentication(context, config);
  const login = await auth.handler(new Request(`${config.origin}/api/auth/sign-in/email`, { method: "POST", headers: { Origin: config.origin, "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) }));
  expect(login.status).toBe(200);
  cookie = login.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
  original = await sharp({ create: { width: 1200, height: 800, channels: 3, background: "#788b65" } }).png().toBuffer();
  portrait = await sharp({ create: { width: 600, height: 1000, channels: 3, background: "#997767" } }).withMetadata({ orientation: 6 }).jpeg().toBuffer();
  first = await mediaService(context).upload({ id: randomUUID(), name: "公开.png", type: "image/png", bytes: original }, actor);
  second = await mediaService(context).upload({ id: randomUUID(), name: "私人.jpg", type: "image/jpeg", bytes: portrait }, actor);
  const webp = await sharp(original).webp().toBuffer();
  recycled = await mediaService(context).upload({ id: randomUUID(), name: "回收.webp", type: "image/webp", bytes: webp }, actor);
  mediaService(context).recycle(recycled.id, recycled.version, actor);
  failedId = randomUUID();
  mkdirSync(path.join(uploadsRoot(context), failedId));
  writeFileSync(path.join(uploadsRoot(context), failedId, "interrupted.bin"), original.subarray(0, 50));
  await expect(mediaService(context).upload({ id: failedId, name: "失败.png", type: "image/png", bytes: original }, actor)).rejects.toMatchObject({ status: 503 });
  mkdirSync(path.join(uploadsRoot(context), "orphan")); writeFileSync(path.join(uploadsRoot(context), "orphan", "piece.bin"), "保留未登记字节");
  const articles = articleService(context);
  let post = articles.createArticle(actor);
  post = articles.saveDraft(post.id, { ...draftValues(post.draft), title: "公开备份文章", slug: "backup-public", markdown: `公开正文\n\n![公开图](/media/${first.id} "公开图注")` }, post.version, actor);
  publicRevision = post.draft.id;
  post = articles.publish(post.id, publicRevision, post.version, actor);
  post = articles.saveDraft(post.id, { ...draftValues(post.draft), markdown: `备份时的私人草稿\n\n![私人图](/media/${second.id})` }, post.version, actor); publicId = post.id;
  let withdrawn = articles.createArticle(actor);
  withdrawn = articles.saveDraft(withdrawn.id, { ...draftValues(withdrawn.draft), title: "撤回正文", slug: "backup-withdrawn", markdown: "曾经公开，现已撤回" }, withdrawn.version, actor);
  withdrawn = articles.publish(withdrawn.id, withdrawn.draft.id, withdrawn.version, actor); articles.unpublish(withdrawn.id, withdrawn.version, actor); withdrawnId = withdrawn.id;
  momentService(context).create({ id: randomUUID(), text: "公开小记", images: [{ mediaId: first.id, alt: "小记描述", caption: "小记图注", source: "" }] }, actor);
  momentService(context).create({ id: randomUUID(), text: "私人小记", images: [{ mediaId: second.id, alt: "私人描述", caption: "私人图注", source: "" }], visibility: "private" }, actor);
  service = backupService(context, config);
  backup = await service.create(actor);
});
afterAll(() => { if (context?.sqlite.open) context.sqlite.close(); });

function backupFile(relative: string) { return path.join(backup.root, ...relative.split("/")); }
function changeManifest(mutator: (manifest: BackupManifest) => void) {
  const filename = backupFile("manifest.json"), checksum = backupFile("manifest.sha256");
  const before = readFileSync(filename), beforeHash = readFileSync(checksum);
  const manifest = JSON.parse(before.toString()) as BackupManifest; mutator(manifest);
  const raw = JSON.stringify(manifest, null, 2) + "\n"; writeFileSync(filename, raw); writeFileSync(checksum, hash(raw) + "\n");
  return () => { writeFileSync(filename, before); writeFileSync(checksum, beforeHash); };
}

describe("完整备份与隔离恢复（真实 SQLite、Sharp 与磁盘）", () => {
  it("最近备份读取有效清单，忽略未完成目录、无效清单和不同环境", async () => {
    const empty = backupService(null, { ...config, backupRoot: path.join(root, "empty-backups") });
    expect(await empty.latestAt()).toBeNull();
    expect(await service.latestAt()).toBe(backup.item.createdAt);
    const newer = `backup-20991231T235959999Z-${randomUUID()}`;
    mkdirSync(path.join(service.root, newer));
    mkdirSync(path.join(service.root, `.${newer}.partial`));
    expect(await service.latestAt()).toBe(backup.item.createdAt);
    const undo = changeManifest(manifest => { manifest.mode = manifest.mode === "development" ? "production" : "development"; });
    try { expect(await service.latestAt()).toBeNull(); } finally { undo(); }
  });
  it("在线快照包含已提交 WAL 数据，配置和每个文件均进入清单", async () => {
    expect(backup.verified).toBe(true); expect(backup.item.media).toBe(4);
    expect(context.sqlite.pragma("journal_mode", { simple: true })).toBe("wal");
    const raw = readFileSync(backupFile("manifest.json"));
    expect(hash(raw)).toBe(readFileSync(backupFile("manifest.sha256"), "utf8").trim());
    const manifest = JSON.parse(raw.toString()) as BackupManifest;
    expect(manifest.files.some(file => file.path === "configuration/runtime.json")).toBe(true);
    expect(manifest.files.some(file => file.path === "application/drizzle/0004_media-storage.sql")).toBe(true);
    expect(raw.toString()).not.toContain(config.secret); expect(raw.toString()).not.toContain(password); expect(raw.toString()).not.toContain(email);
    expect(JSON.parse(readFileSync(backupFile("configuration/runtime.json"), "utf8")).AUTH_SECRET).toBe(config.secret);
    expect(manifest.files.some(file => file.path === "configuration/.env.local")).toBe(false);
    const snapshot = openReadonlyDatabase(backupFile("data/blog.sqlite"));
    try { expect(articleService(snapshot).getAdminArticle(publicId).draft.markdown).toContain("备份时的私人草稿"); expect(databaseInventory(snapshot)).toEqual(manifest.inventory); }
    finally { snapshot.sqlite.close(); }
    expect(existsSync(backupFile("data/blog.sqlite-wal"))).toBe(false);
    expect(existsSync(backupFile("data/blog.sqlite-shm"))).toBe(false);
  });
  it("原图字节与 EXIF 原样保留，回收、失败和孤立文件不被清理", async () => {
    expect(hash(readFileSync(backupFile(`data/uploads/${first.id}/original.png`)))).toBe(hash(original));
    expect(hash(readFileSync(backupFile(`data/uploads/${second.id}/original.jpg`)))).toBe(hash(portrait));
    expect((await sharp(backupFile(`data/uploads/${second.id}/original.jpg`)).metadata()).orientation).toBe(6);
    expect(existsSync(backupFile(`data/uploads/${recycled.id}/original.webp`))).toBe(true);
    expect(readFileSync(backupFile(`data/uploads/${failedId}/interrupted.bin`)).equals(original.subarray(0, 50))).toBe(true);
    expect(readFileSync(backupFile("data/uploads/orphan/piece.bin"), "utf8")).toBe("保留未登记字节");
    expect(backup.verification.report.failedMedia).toBe(1); expect(backup.verification.report.orphanFiles).toBe(2);
  });
  it("完整校验不改写备份数据库或文件，也不以重启代替恢复", async () => {
    const before = hash(readFileSync(backupFile("data/blog.sqlite")));
    const checked = await service.verify(backup.item.id, actor);
    expect(checked.report.database).toBe("ok"); expect(checked.report.publicSnapshots).toBe("ok");
    expect(checked.report.inventory.publicMedia).toEqual([first.id]);
    expect(hash(readFileSync(backupFile("data/blog.sqlite")))).toBe(before);
  });
  it("源库继续编辑后，隔离恢复仍读取备份快照，旧数据不被覆盖", async () => {
    const articles = articleService(context); const current = articles.getAdminArticle(publicId);
    articles.saveDraft(publicId, { ...draftValues(current.draft), markdown: "备份以后继续写的内容" }, current.version, actor);
    const restored = await service.restore(backup.item.id, actor);
    expect(restored.isolated).toBe(true); expect(restored.databasePath).not.toBe(context.filename); expect(restored.sessionsRevoked).toBe(1);
    expect(articleService(context).getAdminArticle(publicId).draft.markdown).toBe("备份以后继续写的内容");
    const copy = openDatabase(restored.databasePath);
    try {
      expect(articleService(copy).getAdminArticle(publicId).draft.markdown).toContain("备份时的私人草稿");
      expect(articleService(copy).getAdminArticle(publicId).publishedRevisionId).toBe(publicRevision);
      expect(articleService(copy).getPublicPost("backup-public").post?.markdown).toContain("公开正文");
      expect(articleService(copy).getPublicPost("backup-public").post?.markdown).not.toContain("私人草稿");
      expect(() => articleService(copy).getPublicPost("backup-withdrawn")).toThrow();
      expect(articleService(copy).getAdminArticle(withdrawnId).status).toBe("withdrawn");
      expect(isMediaPublic(copy, first.id)).toBe(true); expect(isMediaPublic(copy, second.id)).toBe(false);
      expect(mediaService(copy).get(recycled.id).item.state).toBe("recycled"); expect(mediaService(copy).get(failedId).item.state).toBe("failed");
      expect(momentService(copy).listPublic().items[0].text).toBe("公开小记");
      const env = parseEnvironment(readFileSync(restored.runtimeConfig));
      const recoveryConfig = readConfig({ ...env, BACKUP_ROOT: path.join(restored.root, "backups"), RESTORE_ROOT: path.join(restored.root, "restore-checks") });
      expect(recoveryConfig.secret).not.toBe(config.secret); expect(recoveryConfig.origin).toBe("http://127.0.0.1:3300");
      const auth = createAuthentication(copy, recoveryConfig);
      await expect(requireAdmin(new Headers({ cookie }), auth, copy)).rejects.toMatchObject({ status: 401 });
      const login = await auth.handler(new Request(`${recoveryConfig.origin}/api/auth/sign-in/email`, { method: "POST", headers: { Origin: recoveryConfig.origin, "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) }));
      expect(login.status).toBe(200);
    } finally { copy.sqlite.close(); }
    expect((await requireAdmin(new Headers({ cookie }), createAuthentication(context, config), context)).user.id).toBe(actor);
    const plan = await service.plan(restored.id);
    expect(plan.performed).toBe(false); expect(plan.requiresConfirmation).toBe(true); expect(plan.previousDatabase).toBe(context.filename); expect(plan.rollback.length).toBeGreaterThan(1);
  });
  it("多次隔离恢复生成不同目录，原备份保持可验证", async () => {
    const firstCopy = await service.restore(backup.item.id); const secondCopy = await service.restore(backup.item.id);
    expect(firstCopy.root).not.toBe(secondCopy.root); expect(existsSync(firstCopy.databasePath)).toBe(true);
    expect((await service.verify(backup.item.id)).files).toBe(backup.verification.files);
  });
  it("备份文件缺失会阻止校验与恢复，不创建新恢复目录", async () => {
    const file = backupFile(`data/uploads/${first.id}/thumb.webp`), parked = path.join(root, `parked-thumb-${randomUUID()}.webp`);
    const before = readdirSync(service.restoreRoot).length; renameSync(file, parked);
    try { await expect(service.verify(backup.item.id)).rejects.toMatchObject({ code: "BACKUP_FILES_CHANGED" }); await expect(service.restore(backup.item.id)).rejects.toMatchObject({ code: "BACKUP_FILES_CHANGED" }); expect(readdirSync(service.restoreRoot).length).toBe(before); }
    finally { renameSync(parked, file); }
  });
  it("同大小的文件损坏也会被 SHA-256 检出，不修改源媒体", async () => {
    const file = backupFile(`data/uploads/${first.id}/thumb.webp`), before = readFileSync(file), changed = Buffer.from(before); changed[20] ^= 1;
    writeFileSync(file, changed);
    try { await expect(service.verify(backup.item.id)).rejects.toMatchObject({ code: "BACKUP_CHECKSUM_FAILED" }); await expect(service.restore(backup.item.id)).rejects.toMatchObject({ code: "BACKUP_CHECKSUM_FAILED" }); }
    finally { writeFileSync(file, before); }
    expect(hash((await mediaService(context).file(first.id)).data)).toBe(hash(original));
  });
  it("清单校验、格式版本、重复路径与路径穿越均不能绕过", async () => {
    const file = backupFile("manifest.json"), before = readFileSync(file); writeFileSync(file, Buffer.concat([before, Buffer.from(" ")]));
    try { await expect(service.verify(backup.item.id)).rejects.toMatchObject({ code: "BACKUP_CHECKSUM_FAILED" }); }
    finally { writeFileSync(file, before); }
    for (const change of [
      (manifest: BackupManifest) => { (manifest as unknown as { formatVersion: number }).formatVersion = 2; },
      (manifest: BackupManifest) => { manifest.files.push(manifest.files[0]); },
      (manifest: BackupManifest) => { const media = manifest.files.find(file => file.role === "media")!; media.path = "data/uploads/../../secret"; }
    ]) { const undo = changeManifest(change); try { await expect(service.restore(backup.item.id)).rejects.toMatchObject({ status: 400 }); } finally { undo(); } }
  });
  it("未列入清单的文件和目录 junction 都会被拒绝，不跟随链接", async () => {
    const extra = backupFile("unexpected.bin"); writeFileSync(extra, "不能静默忽略");
    try { await expect(service.verify(backup.item.id)).rejects.toMatchObject({ code: "BACKUP_FILES_CHANGED" }); }
    finally { renameSync(extra, path.join(root, "parked-extra.bin")); }
    const junction = backupFile("linked-directory"); symlinkSync(path.join(root, "source"), junction, process.platform === "win32" ? "junction" : "dir");
    try { await expect(service.verify(backup.item.id)).rejects.toMatchObject({ code: "UNSAFE_BACKUP_PATH" }); }
    finally { renameSync(junction, path.join(root, "parked-junction")); }
  });
  it("异常中断的 processing 记录阻止假成功，并保留不完整备份", async () => {
    context.sqlite.prepare("UPDATE media SET state = 'processing' WHERE id = ?").run(failedId);
    try { await expect(service.create(actor)).rejects.toMatchObject({ code: "STORAGE_BUSY" }); expect((await service.list()).items.some(item => item.status === "incomplete")).toBe(true); }
    finally { context.sqlite.prepare("UPDATE media SET state = 'failed' WHERE id = ?").run(failedId); }
    expect(existsSync(path.join(uploadsRoot(context), failedId, "interrupted.bin"))).toBe(true);
  });
  it("备份期间新上传被明确拒绝，释放 gate 后可以继续上传", async () => {
    const input = { id: randomUUID(), name: "备份并发.png", type: "image/png", bytes: original };
    await withMediaSnapshot(context, async () => { await expect(mediaService(context).upload(input, actor)).rejects.toMatchObject({ code: "STORAGE_BUSY", status: 503 }); await expect(service.create()).rejects.toMatchObject({ code: "STORAGE_BUSY" }); });
    expect((await mediaService(context).upload(input, actor)).state).toBe("ready");
  });
  it("损坏的就绪原图不能被备份为成功，原文件仍保留待修复", async () => {
    const file = path.join(uploadsRoot(context), second.id, "original.jpg"), before = readFileSync(file), changed = Buffer.from(before); changed[20] ^= 1; writeFileSync(file, changed);
    try { await expect(service.create()).rejects.toMatchObject({ code: "MEDIA_FILE_CORRUPT" }); }
    finally { writeFileSync(file, before); }
    expect(existsSync(file)).toBe(true);
  });
  it("非管理员不能通过服务层创建、校验或隔离恢复", async () => {
    const other = randomUUID();
    await expect(service.create(other)).rejects.toMatchObject({ status: 403 }); await expect(service.verify(backup.item.id, other)).rejects.toMatchObject({ status: 403 }); await expect(service.restore(backup.item.id, other)).rejects.toMatchObject({ status: 403 });
  });
  it("危险根目录、环境混用和缺失数据库被拒绝，不初始化空库", () => {
    for (const backupRoot of ["public/backups", "node_modules/backups", ".next-local/backups", uploadsRoot(context)]) expect(() => backupService(context, { ...config, backupRoot: path.resolve(backupRoot) })).toThrow();
    expect(() => backupService(context, { ...config, restoreRoot: path.dirname(context.filename) })).toThrow();
    expect(() => backupService(context, { ...config, databasePath: path.join(root, "another.sqlite") })).toThrow();
    const missing = path.join(root, "never-created.sqlite"); expect(() => openReadonlyDatabase(missing)).toThrow(); expect(existsSync(missing)).toBe(false);
  });
  it("依赖指纹不匹配时拒绝恢复，即使新清单和文件哈希都正确", async () => {
    const file = backupFile("application/package-lock.json"), before = readFileSync(file), changed = Buffer.concat([before, Buffer.from("\n")]); writeFileSync(file, changed);
    const undo = changeManifest(manifest => { const entry = manifest.files.find(item => item.path === "application/package-lock.json")!; entry.bytes = changed.length; entry.sha256 = hash(changed); manifest.application.lockHash = entry.sha256; });
    try { await expect(service.restore(backup.item.id)).rejects.toMatchObject({ code: "BACKUP_INCOMPATIBLE" }); }
    finally { writeFileSync(file, before); undo(); }
  });
  it("新目录导出会再次完整校验，已有目标不能被覆盖", async () => {
    const target = path.join(root, "exported"); const exported = await service.exportTo(backup.item.id, target);
    expect(exported.verified).toBe(true); expect(exported.manifestHash).toBe(backup.verification.manifestHash);
    await expect(service.exportTo(backup.item.id, target)).rejects.toMatchObject({ code: "EXPORT_TARGET_EXISTS" });
    expect(hash(readFileSync(path.join(target, "data", "uploads", first.id, "original.png")))).toBe(hash(original));
  });
  it("隔离配置不能改为实际数据库或注入未允许的环境项", async () => {
    const restored = await service.restore(backup.item.id);
    const reportFile = path.join(restored.root, "restore-report.json"), originalReport = readFileSync(reportFile), originalRuntime = readFileSync(restored.runtimeConfig);
    try {
      for (const changed of [originalRuntime.toString().replace(/^DATABASE_PATH=.*$/m, `DATABASE_PATH=${JSON.stringify(context.filename)}`), originalRuntime.toString() + "NODE_OPTIONS=--inspect\n"]) {
        writeFileSync(restored.runtimeConfig, changed);
        const report = JSON.parse(originalReport.toString()); report.runtimeHash = hash(changed); writeFileSync(reportFile, JSON.stringify(report));
        await expect(service.recovery(restored.id)).rejects.toMatchObject({ code: "INVALID_RECOVERY" });
      }
    } finally { writeFileSync(restored.runtimeConfig, originalRuntime); writeFileSync(reportFile, originalReport); }
    expect((await service.recovery(restored.id)).databasePath).toBe(restored.databasePath);
  });
  it("分层策略合并近期、周和月代表，并使用中国时区的周边界", () => {
    const samples = Array.from({ length: 25 }, (_, index) => { const date = new Date("2026-12-08T10:00:00.000Z"); date.setUTCDate(date.getUTCDate() - index * 10); return { ...backup.item, id: `sample-${index}`, createdAt: date.toISOString() }; });
    const result = planBackupRetention([...samples, { ...backup.item, id: "invalid", status: "invalid" }]);
    for (const sample of samples.slice(0, 7)) expect(result.keep).toContain(sample.id);
    expect(result.candidates.length).toBeGreaterThan(0); expect(result.keep.length + result.candidates.length).toBe(25); expect(result.protected).toEqual(["invalid"]);
    const today = Array.from({ length: 7 }, (_, index) => ({ ...backup.item, id: `today-${index}`, createdAt: "2026-12-08T10:00:00.000Z" }));
    const boundary = planBackupRetention([...today, { ...backup.item, id: "monday", createdAt: "2026-12-06T17:00:00.000Z" }, { ...backup.item, id: "sunday", createdAt: "2026-12-06T15:00:00.000Z" }]);
    expect(boundary.keep).toContain("sunday"); expect(boundary.candidates.map(item => item.id)).toContain("monday");
    expect(result.policy.automaticDeletion).toBe(false);
  });
  it("分层保留建议只报告，不删除完整、不完整备份或源媒体", async () => {
    const before = readdirSync(service.root).sort(); const plan = planBackupRetention(await service.allSummaries());
    expect(plan.policy).toEqual({ recent: 7, weekly: 4, monthly: 6, automaticDeletion: false }); expect(plan.keep).toContain(backup.item.id); expect(plan.protected.length).toBeGreaterThan(0); expect(plan.requiresConfirmation).toBe(true);
    expect(readdirSync(service.root).sort()).toEqual(before); expect(existsSync(path.join(uploadsRoot(context), recycled.id, "original.webp"))).toBe(true);
  });
  it("旧数据库备份只在隔离副本应用新增迁移，源库和备份不改写", async () => {
    const folder = path.join(root, "old-migrations"); mkdirSync(folder); mkdirSync(path.join(folder, "meta"));
    const journal = JSON.parse(readFileSync(path.resolve("drizzle/meta/_journal.json"), "utf8")); journal.entries = journal.entries.slice(0, 5);
    writeFileSync(path.join(folder, "meta", "_journal.json"), JSON.stringify(journal));
    for (const item of journal.entries) copyFileSync(path.resolve("drizzle", `${item.tag}.sql`), path.join(folder, `${item.tag}.sql`));
    const legacy = openDatabase(path.join(root, "legacy", "blog.sqlite"));
    try {
      applyMigrations(legacy, folder);
      const legacyActor = await initializeAdmin(legacy, { email: `legacy-${randomUUID()}@example.test`, password });
      const legacyConfig = readConfig({ DATABASE_PATH: legacy.filename, AUTH_SECRET: randomBytes(48).toString("base64url"), BACKUP_ROOT: path.join(root, "legacy-backups"), RESTORE_ROOT: path.join(root, "legacy-restores") });
      const manager = backupService(legacy, legacyConfig), saved = await manager.create(legacyActor);
      const staged = await manager.restore(saved.item.id);
      expect((legacy.sqlite.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get() as { n: number }).n).toBe(5);
      const copy = openReadonlyDatabase(staged.databasePath);
      try { expect((copy.sqlite.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get() as { n: number }).n).toBeGreaterThan(5); expect(copy.sqlite.prepare("SELECT name FROM sqlite_schema WHERE name='content_imports'").get()).toBeTruthy(); }
      finally { copy.sqlite.close(); }
      expect((await manager.verify(saved.item.id)).report.inventory.tables.find(item => item.name === "__drizzle_migrations")?.rows).toBe(5);
    } finally { legacy.sqlite.close(); }
  });
  it("原数据库和媒体丢失时仍能从独立导出副本恢复，不创建空源库", async () => {
    const sourceRoot = path.dirname(context.filename), parked = path.join(root, "source-absent");
    context.sqlite.close(); renameSync(sourceRoot, parked);
    try {
      expect(existsSync(config.databasePath)).toBe(false);
      const exported = path.join(root, "exported");
      const recoveredConfig = await readBackupConfiguration(exported);
      expect(recoveredConfig.secret).toBe(config.secret);
      const offline = backupService(null, { ...recoveredConfig, backupRoot: config.backupRoot, restoreRoot: config.restoreRoot });
      const verified = await offline.verifyFrom(exported); expect(verified.report.inventory.media).toBe(4);
      const restored = await offline.restoreFrom(exported);
      expect(existsSync(config.databasePath)).toBe(false); expect((await offline.plan(restored.id)).performed).toBe(false);
      const copy = openReadonlyDatabase(restored.databasePath);
      try { expect(articleService(copy).getAdminArticle(publicId).draft.markdown).toContain("备份时的私人草稿"); expect(isMediaPublic(copy, first.id)).toBe(true); expect(isMediaPublic(copy, second.id)).toBe(false); }
      finally { copy.sqlite.close(); }
      expect(hash(readFileSync(path.join(path.dirname(restored.databasePath), "uploads", first.id, "original.png")))).toBe(hash(original));
      await expect(offline.create()).rejects.toMatchObject({ code: "SOURCE_DATABASE_REQUIRED" });
    } finally { renameSync(parked, sourceRoot); context = openDatabase(config.databasePath); service = backupService(context, config); }
  });
});
