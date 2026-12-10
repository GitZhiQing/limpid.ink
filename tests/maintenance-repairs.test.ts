/// <reference types="vitest/globals" />
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { openDatabase, applyMigrations, type DatabaseContext } from "../src/server/db";
import { initializeAdmin } from "../src/server/admin-account";
import { maintenanceService } from "../src/server/maintenance";
import { createAuthentication, requireAdmin } from "../src/server/auth";
import { readConfig } from "../src/server/config";
import { mediaService, uploadsRoot, withMediaSnapshot } from "../src/server/media";
import { articleService } from "../src/server/articles";
import { draftValues } from "../src/lib/content";
import { backupService } from "../src/server/backups";

let context: DatabaseContext, actor: string;
let root: string, original: Buffer;
const email = `owner-${randomUUID()}@example.test`, password = randomBytes(24).toString("base64url");
const hash = (value: Buffer) => createHash("sha256").update(value).digest("hex");
beforeAll(async () => {
  const base = path.resolve(".test-data"); if (!existsSync(base)) mkdirSync(base);
  root = mkdtempSync(path.join(base, "maintenance-repair-")); context = openDatabase(path.join(root, "data", "blog.sqlite")); applyMigrations(context);
  actor = await initializeAdmin(context, { email, password });
  original = await sharp({ create: { width: 800, height: 600, channels: 3, background: "#687864" } }).png().toBuffer();
});
afterAll(() => context.sqlite.close());
const config = () => readConfig({ DATABASE_PATH: context.filename, APP_URL: "http://127.0.0.1:3000", AUTH_SECRET: "a".repeat(48), BACKUP_ROOT: path.join(root, "backups"), RESTORE_ROOT: path.join(root, "restores") });
const upload = () => mediaService(context).upload({ id: randomUUID(), bytes: original, name: "repair.png", type: "image/png" }, actor);
it("操作记录准确分页、筛选与详情白名单，不泄露凭证", () => {
  for (let index = 0; index < 30; index++) context.sqlite.prepare("INSERT INTO audit_log (id, actor_id, action, resource_id, details, created_at) VALUES (?,?,?,?,?,?)").run(randomUUID(), actor, "test.action", `resource-${index}`, JSON.stringify({ number: index, secret: "private-secret", token: "private-token", markdown: "private-draft" }), Date.now());
  const service = maintenanceService(context);
  const first = service.audits({ action: "test.action", page: 1 }, actor), second = service.audits({ action: "test.action", page: 2 }, actor);
  expect(first.total).toBe(30); expect(first.items.length).toBe(25); expect(second.items.length).toBe(5);
  expect(new Set([...first.items, ...second.items].map(item => item.id)).size).toBe(30); expect(JSON.stringify(first)).not.toContain("private-");
  expect(service.audits({ action: "test.action", resource: "resource-29" }, actor).total).toBe(1);
  expect(() => service.audits({}, randomUUID())).toThrow(); expect(() => service.audits({ from: "2026-12-09", to: "2026-12-08" }, actor)).toThrow();
});
it("操作记录写出对象名称，可排除登录；概要记得每份备份的核对时间", () => {
  const service = maintenanceService(context);
  let post = articleService(context).createArticle(actor);
  post = articleService(context).saveDraft(post.id, { ...draftValues(post.draft), title: "记录里的文章名" }, post.version, actor);
  const login = randomUUID(), backupId = "backup-20261209T164119123Z-0b7d6c1e-2f4a-4b8e-9c3d-1a2b3c4d5e6f";
  const insert = context.sqlite.prepare("INSERT INTO audit_log (id, actor_id, action, resource_id, details, created_at) VALUES (?,?,?,?,?,?)");
  insert.run(randomUUID(), actor, "auth.login", login, "{}", Date.now() + 1000);
  insert.run(randomUUID(), actor, "backup.verify", backupId, "{}", Date.now() + 2000);
  const all = service.audits({}, actor), content = service.audits({ kind: "content" }, actor), auth = service.audits({ kind: "auth" }, actor);
  expect(all.items.some(item => item.action === "auth.login")).toBe(true);
  expect(content.items.some(item => item.action.startsWith("auth.") || item.action.startsWith("session."))).toBe(false);
  expect(auth.items.every(item => item.action.startsWith("auth.") || item.action.startsWith("session."))).toBe(true);
  expect(content.total + auth.total).toBe(all.total); expect(all.logins).toBeGreaterThanOrEqual(1);
  expect(content.items.find(item => item.action === "article.save" && item.resourceId === post.id)?.subject).toBe("《记录里的文章名》");
  expect(content.items.find(item => item.resourceId === backupId)?.subject).toBe("12 月 10 日 00:41 的备份");
  expect(all.items.find(item => item.resourceId === login)?.subject).toBeNull();
  const overview = service.overview(actor, randomUUID());
  expect(overview.checks[backupId]).toMatchObject({ ok: true }); expect(overview.lastCheck).toBeNull();
});
it("会话不返回 token，撤销会话立即失效且当前会话保留", async () => {
  const auth = createAuthentication(context, config());
  const login = async () => { const response = await auth.handler(new Request(`${config().origin}/api/auth/sign-in/email`, { method: "POST", headers: { Origin: config().origin, "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) })); expect(response.status).toBe(200); return response.headers.getSetCookie().map(value => value.split(";")[0]).join("; "); };
  const first = await login(), second = await login(); const current = await requireAdmin(new Headers({ cookie: second }), auth, context);
  const service = maintenanceService(context), list = service.sessions(actor, current.session.id); expect(JSON.stringify(list)).not.toContain("token");
  const other = list.items.find(item => !item.current)!; expect(service.revoke({ scope: "one", id: other.id, createdAt: other.createdAt, confirm: true }, actor, current.session.id).revoked).toBe(1);
  await expect(requireAdmin(new Headers({ cookie: first }), auth, context)).rejects.toMatchObject({ status: 401 }); expect((await requireAdmin(new Headers({ cookie: second }), auth, context)).user.id).toBe(actor);
  expect(() => service.revoke({ scope: "one", id: current.session.id, createdAt: current.session.createdAt.toISOString(), confirm: true }, actor, current.session.id)).toThrow();
});
it("派生图重建保留原图与旧文件，公开引用、图注和历史不变", async () => {
  const image = await upload();
  let post = articleService(context).createArticle(actor); post = articleService(context).saveDraft(post.id, { ...draftValues(post.draft), title: "修复文章", markdown: `![描述](/media/${image.id} "历史图注")` }, post.version, actor); post = articleService(context).publish(post.id, post.draft.id, post.version, actor);
  const originalPath = path.join(uploadsRoot(context), image.id, "original.png"), thumb = path.join(uploadsRoot(context), image.id, "thumb.webp"); const oldThumb = readFileSync(thumb);
  const repaired = await mediaService(context).repair(image.id, image.version, actor);
  expect(repaired.state).toBe("ready"); expect(repaired.storedBytes).toBeGreaterThan(image.storedBytes); expect(hash(readFileSync(originalPath))).toBe(hash(original)); expect(readFileSync(thumb).equals(oldThumb)).toBe(true);
  expect((await mediaService(context).inspect(image.id, actor)).ok).toBe(true); expect(articleService(context).getAdminArticle(post.id).draft.markdown).toContain("历史图注");
  const backup = await backupService(context, config()).create(actor); expect(backup.verified).toBe(true); expect(backup.verification.report.orphanFiles).toBeGreaterThan(0);
});
it("丢失或同大小损坏派生文件可重建，旧异常文件未删除", async () => {
  const image = await upload(), thumb = path.join(uploadsRoot(context), image.id, "thumb.webp"), parked = path.join(uploadsRoot(context), image.id, "thumb-parked.webp"); renameSync(thumb, parked);
  expect((await mediaService(context).inspect(image.id, actor)).ok).toBe(false);
  const repaired = await mediaService(context).repair(image.id, image.version, actor); expect((await mediaService(context).inspect(image.id, actor)).ok).toBe(true); expect(existsSync(parked)).toBe(true); expect(repaired.id).toBe(image.id);
});
it("中断上传可恢复，损坏原图需哈希相同的备份字节且不覆盖损坏文件", async () => {
  const image = await upload(); context.sqlite.prepare("UPDATE media SET state='processing' WHERE id=?").run(image.id);
  let repaired = await mediaService(context).repair(image.id, image.version, actor); expect(repaired.state).toBe("ready");
  const source = path.join(uploadsRoot(context), image.id, "original.png"), damaged = Buffer.from(original); damaged[20] ^= 1; writeFileSync(source, damaged);
  await expect(mediaService(context).repair(image.id, repaired.version, actor)).rejects.toMatchObject({ status: 409 });
  repaired = mediaService(context).quarantine(image.id, repaired.version, actor); expect(repaired.state).toBe("failed"); await expect(mediaService(context).file(image.id)).rejects.toMatchObject({ status: 404 });
  await expect(mediaService(context).repair(image.id, repaired.version, actor, Buffer.alloc(original.length))).rejects.toMatchObject({ status: 409 });
  const recovered = await mediaService(context).repair(image.id, repaired.version, actor, original); expect(recovered.state).toBe("ready"); expect(readFileSync(source).equals(damaged)).toBe(true); expect(hash((await mediaService(context).file(image.id)).data)).toBe(hash(original));
});
it("修复额度、乐观锁、鉴权与备份互斥失败不删除文件", async () => {
  const image = await upload();
  await expect(mediaService(context, image.storedBytes).repair(image.id, image.version, actor)).rejects.toMatchObject({ code: "MEDIA_QUOTA_EXCEEDED" });
  await expect(mediaService(context).repair(image.id, image.version + 1, actor)).rejects.toMatchObject({ status: 409 });
  await expect(mediaService(context).repair(image.id, image.version, randomUUID())).rejects.toMatchObject({ status: 403 });
  await withMediaSnapshot(context, async () => { await expect(mediaService(context).repair(image.id, image.version, actor)).rejects.toMatchObject({ code: "STORAGE_BUSY" }); });
  expect(hash((await mediaService(context).file(image.id)).data)).toBe(hash(original));
});
it("完整性检查结果持久化，失败记录不会伪装成功", async () => {
  const service = maintenanceService(context, config()); await service.check(actor); expect(service.checks(actor)[0].ok).toBe(true);
  const image = await upload(); context.sqlite.prepare("UPDATE media SET state='processing' WHERE id=?").run(image.id);
  try { await expect(service.check(actor)).rejects.toMatchObject({ code: "STORAGE_BUSY" }); expect(service.checks(actor)[0]).toMatchObject({ ok: false, code: "STORAGE_BUSY" }); }
  finally { context.sqlite.prepare("UPDATE media SET state='ready' WHERE id=?").run(image.id); }
});
