import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { parse as parseEnvironment } from "dotenv";
import { initializeAdmin, ensureDevelopmentAdmin } from "../src/server/admin-account";
import { applyMigrations, openDatabase, openReadonlyDatabase } from "../src/server/db";
import { readConfig } from "../src/server/config";
import { backupService } from "../src/server/backups";
import { articleService } from "../src/server/articles";
import { latestBuild } from "../scripts/build-cache";
import { scratch } from "./support/scratch";

// This is a restore test, not a restart test: the source is changed after backup, then its
// uploads are parked. The application starts from newly copied DB/media and a rotated secret.
const local = process.argv.includes("--local");
// Development-mode data must sit under data/development/ (readConfig enforces it); the rest goes to the
// run's scratch directory in the system temp folder.
const root = local ? path.resolve("data/development", `backup-process-${randomUUID()}`) : scratch("backup-process");
mkdirSync(root, { recursive: true });
const filename = path.join(root, "source", "blog.sqlite");
const email = `owner-${randomUUID()}@example.test`, password = randomBytes(local ? 8 : 24).toString("base64url"), secret = randomBytes(48).toString("base64url");
const origin = "http://127.0.0.1:3400";
const config = readConfig({ APP_URL: origin, DATABASE_PATH: filename, AUTH_SECRET: secret, LIMPID_LOCAL_DEVELOPMENT: local ? "1" : "0", BACKUP_ROOT: path.join(root, "backups"), RESTORE_ROOT: path.join(root, "restores") });
const found = latestBuild(local ? "local" : "e2e");
assert.ok(found, local ? "请先运行 npm run build:local；此检查不会自己构建。" : "请先运行一次 npm run test:e2e 生成测试构建；此检查不会自己构建。");
const build: string = found;
const initial = openDatabase(filename);
try { applyMigrations(initial); if (local) await ensureDevelopmentAdmin(initial, config, { email, password }); else await initializeAdmin(initial, { email, password }); }
finally { initial.sqlite.close(); }
let child: ChildProcess | null = null, cookie = "";
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
async function boot(databasePath: string, authSecret: string) {
  child = spawn(process.execPath, [path.resolve("node_modules/next/dist/bin/next"), "start", "--hostname", "127.0.0.1", "--port", "3400"], { cwd: process.cwd(), env: { ...process.env, APP_URL: origin, DATABASE_PATH: databasePath, AUTH_SECRET: authSecret, LIMPID_LOCAL_DEVELOPMENT: local ? "1" : "0", LIMPID_DIST_DIR: build, BACKUP_ROOT: config.backupRoot, RESTORE_ROOT: config.restoreRoot, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1" }, stdio: ["ignore", "pipe", "pipe"] });
  const server = child;
  await new Promise<void>((resolve, reject) => {
    let output = ""; const timeout = setTimeout(() => reject(new Error("隔离测试应用未按时启动。")), 60000);
    server.stdout!.on("data", data => { output += String(data); if (output.includes("Ready")) { clearTimeout(timeout); resolve(); } });
    server.stderr!.on("data", () => { /* do not expose credentials or request details */ });
    server.once("error", () => { clearTimeout(timeout); reject(new Error("无法启动隔离测试应用。")); });
    server.once("exit", code => { clearTimeout(timeout); reject(new Error(`隔离测试应用提前退出：${code}`)); });
  });
  assert.equal((await fetch(`${origin}/api/auth/get-session`)).status, 200);
}
async function stop() {
  if (!child || child.exitCode !== null) { child = null; return; }
  const server = child;
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => { server.kill("SIGKILL"); reject(new Error("隔离测试应用未正常停止。")); }, 10000);
    server.once("exit", () => { clearTimeout(timeout); resolve(); }); server.kill("SIGTERM");
  }); child = null;
}
async function request(route: string, method = "GET", body?: unknown, authenticated = true) {
  return fetch(`${origin}${route}`, { method, headers: { ...(authenticated && cookie ? { Cookie: cookie } : {}), ...(method !== "GET" ? { Origin: origin, "Content-Type": "application/json" } : {}) }, body: method === "GET" ? undefined : JSON.stringify(body ?? {}) });
}
async function successful(route: string, method = "GET", body?: unknown) {
  const response = await request(route, method, body); assert.ok(response.ok, `${method} ${route} 返回 ${response.status}`); return response.json();
}
async function login() {
  const response = await request("/api/auth/sign-in/email", "POST", { email, password }, false); assert.equal(response.status, 200);
  cookie = response.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
}
async function upload(bytes: Buffer, name: string) {
  const response = await fetch(`${origin}/api/admin/media`, { method: "POST", headers: { Cookie: cookie, Origin: origin, "Content-Type": "image/png", "X-Upload-ID": randomUUID(), "X-File-Name": name }, body: new Uint8Array(bytes) });
  assert.equal(response.status, 201); return response.json();
}
try {
  await boot(filename, secret); await login();
  const original = await sharp({ create: { width: 800, height: 600, channels: 3, background: "#849a7c" } }).png().toBuffer();
  const privateImage = await sharp({ create: { width: 500, height: 700, channels: 3, background: "#aa8a7c" } }).png().toBuffer();
  const publicMedia = await upload(original, "restore-public.png"), privateMedia = await upload(privateImage, "restore-private.png");
  const category = await successful("/api/admin/taxonomy", "POST", { kind: "category", name: "恢复分类", slug: "restore-category" });
  await successful(`/api/admin/taxonomy/${category.id}`, "PATCH", { kind: "category", expectedVersion: category.version, name: "恢复后的稳定名称" });
  let post = await successful("/api/admin/posts", "POST", {});
  const draft = { title: "真实备份恢复文章", slug: "recovery-old", markdown: `备份中的公开正文\n\n![公开原图](/media/${publicMedia.id} "备份图注")`, categoryId: category.id, tagIds: [], pinned: false, publishedAt: null };
  post = await successful(`/api/admin/posts/${post.id}/draft`, "PUT", { expectedVersion: post.version, draft });
  post = await successful(`/api/admin/posts/${post.id}/publish`, "POST", { expectedVersion: post.version, revisionId: post.draft.id });
  post = await successful(`/api/admin/posts/${post.id}/draft`, "PUT", { expectedVersion: post.version, draft: { ...draft, slug: "recovery-proof" } });
  post = await successful(`/api/admin/posts/${post.id}/publish`, "POST", { expectedVersion: post.version, revisionId: post.draft.id });
  const publicRevision = post.draft.id, publicUpdatedAt = post.publicUpdatedAt;
  post = await successful(`/api/admin/posts/${post.id}/draft`, "PUT", { expectedVersion: post.version, draft: { ...draft, slug: "recovery-proof", markdown: `备份中的私人草稿\n\n![私人原图](/media/${privateMedia.id})` } });
  let withdrawn = await successful("/api/admin/posts", "POST", {});
  withdrawn = await successful(`/api/admin/posts/${withdrawn.id}/draft`, "PUT", { expectedVersion: withdrawn.version, draft: { ...draft, title: "备份中的撤回文章", slug: "recovery-withdrawn", markdown: "已撤回内容" } });
  withdrawn = await successful(`/api/admin/posts/${withdrawn.id}/publish`, "POST", { expectedVersion: withdrawn.version, revisionId: withdrawn.draft.id });
  await successful(`/api/admin/posts/${withdrawn.id}/unpublish`, "POST", { expectedVersion: withdrawn.version });
  const moment = await successful("/api/admin/moments", "POST", { id: randomUUID(), text: "备份中的公开小记", images: [{ mediaId: publicMedia.id, alt: "小记独立描述", caption: "小记独立图注", source: "" }] });
  const hidden = await successful("/api/admin/moments", "POST", { id: randomUUID(), text: "备份中的私人小记", visibility: "private", images: [{ mediaId: privateMedia.id, alt: "私人小记图", caption: "私人图注", source: "" }] });
  const settings = await successful("/api/admin/settings");
  await successful("/api/admin/settings", "PUT", { expectedVersion: settings.version, values: { ...settings.values, title: "恢复站点标题", aboutMarkdown: `备份中的关于正文\n\n![关于公开图](/media/${publicMedia.id})` } });
  assert.equal((await request(`/media/${privateMedia.id}`, "GET", undefined, false)).status, 404);
  const about = await successful("/api/admin/about");
  const aboutDraft = await successful("/api/admin/about", "PUT", { expectedVersion: about.version, markdown: `关于页未发布内容\n\n![草稿图片](/media/${privateMedia.id})` });
  const backup = await successful("/api/admin/backups", "POST", { action: "create" });
  assert.equal(backup.verified, true); assert.ok(!("root" in backup));
  assert.ok(existsSync(path.join(backupService(null, config).root, backup.item.id, "manifest.json")));
  post = await successful(`/api/admin/posts/${post.id}/draft`, "PUT", { expectedVersion: post.version, draft: { ...draft, slug: "recovery-proof", markdown: "备份后源库继续写作" } });
  const sourceCookie = cookie;
  await stop();
  const uploads = path.join(path.dirname(filename), "uploads"), parkedUploads = path.join(path.dirname(filename), "uploads-parked");
  renameSync(uploads, parkedUploads);
  const parkedSource = path.join(root, "source-parked"), parkedFilename = path.join(parkedSource, "blog.sqlite");
  renameSync(path.dirname(filename), parkedSource);
  assert.ok(!existsSync(filename), "源数据库已隔离，恢复不能依赖仍存在的源库。");
  const offline = backupService(null, config);
  const restored = await offline.restore(backup.item.id);
  assert.notEqual(restored.databasePath, filename); assert.equal(restored.sessionsRevoked, 1);
  assert.equal((await offline.plan(restored.id)).performed, false);
  assert.ok(!existsSync(uploads), "原媒体目录已隔离，不能让恢复应用读到源媒体。");
  const runtime = parseEnvironment(readFileSync(restored.runtimeConfig)); assert.notEqual(runtime.AUTH_SECRET, secret);
  await boot(restored.databasePath, runtime.AUTH_SECRET);
  cookie = sourceCookie; assert.equal((await request("/api/admin/session")).status, 401, "复制的旧会话不能重放"); await login();
  const loaded = await successful(`/api/admin/posts/${post.id}`);
  assert.ok(loaded.draft.markdown.includes("备份中的私人草稿")); assert.ok(!loaded.draft.markdown.includes("备份后源库")); assert.equal(loaded.publishedRevisionId, publicRevision); assert.equal(loaded.publicUpdatedAt, publicUpdatedAt);
  const publicPost = await (await request("/api/posts/recovery-proof", "GET", undefined, false)).json();
  assert.ok(publicPost.html.includes("备份中的公开正文")); assert.ok(!publicPost.html.includes("私人草稿"));
  const old = await fetch(`${origin}/posts/recovery-old`, { redirect: "manual" }); assert.equal(old.status, 308); assert.ok(old.headers.get("location")?.includes("recovery-proof"));
  assert.equal((await request("/posts/recovery-withdrawn", "GET", undefined, false)).status, 404);
  const search = await (await request(`/api/posts?q=${encodeURIComponent("私人草稿")}`, "GET", undefined, false)).json(); assert.equal(search.matched, 0);
  const publicFile = await request(`/media/${publicMedia.id}`, "GET", undefined, false); assert.equal(publicFile.status, 200); assert.equal(hash(Buffer.from(await publicFile.arrayBuffer())), hash(original));
  assert.equal((await request(`/media/${publicMedia.id}?variant=thumb`, "GET", undefined, false)).status, 200);
  assert.equal((await request(`/media/${privateMedia.id}`, "GET", undefined, false)).status, 404);
  assert.equal((await request(`/media/${privateMedia.id}`)).status, 200);
  const moments = await (await request("/api/moments", "GET", undefined, false)).json(); assert.equal(moments.items[0].text, "备份中的公开小记"); assert.equal(moments.items[0].images[0].caption, "小记独立图注");
  assert.equal((await successful(`/api/admin/moments/${hidden.id}`)).text, "备份中的私人小记");
  const recoveredSettings = await successful("/api/admin/settings"); assert.equal(recoveredSettings.values.title, "恢复站点标题");
  assert.deepEqual(await successful("/api/admin/about"), aboutDraft);
  const publicAbout = await (await request("/about", "GET", undefined, false)).text();
  assert.ok(publicAbout.includes("备份中的关于正文"));
  assert.ok(!publicAbout.includes("关于页未发布内容"));
  const taxonomy = await successful("/api/admin/taxonomy"); assert.equal(taxonomy.categories[0].slug, "restore-category"); assert.equal(taxonomy.categories[0].name, "恢复后的稳定名称");
  await successful(`/api/admin/posts/${post.id}/unpublish`, "POST", { expectedVersion: loaded.version });
  await successful(`/api/admin/moments/${moment.id}`, "PATCH", { expectedVersion: moment.version, visibility: "private" });
  const editedAbout = await successful("/api/admin/about", "PUT", { expectedVersion: aboutDraft.version, markdown: "恢复后移除公开图片" });
  await successful("/api/admin/about", "POST", { expectedVersion: editedAbout.version });
  assert.equal((await request(`/media/${publicMedia.id}`, "GET", undefined, false)).status, 404); assert.equal((await request(`/media/${publicMedia.id}`)).status, 200);
  await stop();
  const unchangedSource = openReadonlyDatabase(parkedFilename);
  try { assert.equal(articleService(unchangedSource).getAdminArticle(post.id).draft.markdown, "备份后源库继续写作"); assert.equal((unchangedSource.sqlite.prepare("SELECT count(*) AS n FROM sessions").get() as { n: number }).n, 1); assert.equal((await offline.verify(backup.item.id)).report.database, "ok"); }
  finally { unchangedSource.sqlite.close(); }
  assert.ok(existsSync(path.join(parkedSource, "uploads-parked"))); assert.ok(!existsSync(filename));
  console.log(local ? "通过：开发模式完整备份与隔离恢复，使用真实管理员与配套生产构建。" : "通过：正式模式完整备份与隔离恢复，使用真实管理员与配套生产构建。");
  console.log("通过：源库备份后继续编辑且原媒体目录已隔离；新数据库、原图、派生图与配置独立可用，不是同库重启测试。");
  console.log("通过：新密钥及会话撤销、草稿/公开快照、历史与旧地址、撤回、设置、分类、小记与匿名媒体权限均正确。");
  console.log("通过：原数据库、账号会话、原媒体和备份未覆盖或删除；安全切换与回滚仅生成计划，未执行。");
} finally { await stop(); }
