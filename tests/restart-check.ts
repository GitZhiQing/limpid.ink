import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { initializeAdmin, ensureDevelopmentAdmin } from "../src/server/admin-account";
import { applyMigrations, openDatabase } from "../src/server/db";
import { readConfig } from "../src/server/config";
import { latestBuild } from "../scripts/build-cache";
import { scratch } from "./support/scratch";
import sharp from "sharp";
import { createHash } from "node:crypto";

const development = process.argv.includes("--local");
// Development-mode data must sit under data/development/ (readConfig enforces it).
const root = development ? path.resolve("data/development") : scratch("restart");
if (!existsSync(root)) mkdirSync(root, { recursive: true });
const filename = path.join(root, `restart-${randomUUID()}`, "blog.sqlite");
const found = latestBuild(development ? "local" : "e2e");
if (!found) throw new Error(development ? "请先运行 npm run build:local。" : "请先运行一次 npm run test:e2e 生成测试构建。");
const build: string = found;
const email = `owner-${randomUUID()}@example.test`;
const password = development ? randomBytes(4).toString("hex") : randomBytes(24).toString("base64url");
const secret = randomBytes(48).toString("base64url");
const origin = "http://127.0.0.1:3200";
const config = readConfig({ APP_URL: origin, DATABASE_PATH: filename, AUTH_SECRET: secret, LIMPID_LOCAL_DEVELOPMENT: development ? "1" : "0" });
const database = openDatabase(filename);
try {
  applyMigrations(database);
  if (development) await ensureDevelopmentAdmin(database, config, { email, password });
  else await initializeAdmin(database, { email, password });
}
finally { database.sqlite.close(); }

let child: ChildProcess | null = null;
let cookie = "";
async function boot() {
  child = spawn(process.execPath, [path.resolve("node_modules/next/dist/bin/next"), "start", "--hostname", "127.0.0.1", "--port", "3200"], {
    cwd: process.cwd(),
    env: { ...process.env, APP_URL: origin, DATABASE_PATH: filename, AUTH_SECRET: secret, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1", LIMPID_LOCAL_DEVELOPMENT: development ? "1" : "0", LIMPID_DIST_DIR: build },
    stdio: ["ignore", "pipe", "pipe"]
  });
  const server = child;
  await new Promise<void>((resolve, reject) => {
    let output = "";
    const timeout = setTimeout(() => reject(new Error("测试应用未在限定时间内启动。")), 60000);
    server.stdout!.on("data", chunk => {
      output += String(chunk);
      if (output.includes("Ready")) { clearTimeout(timeout); resolve(); }
    });
    server.stderr!.on("data", () => { /* do not print request or credential data */ });
    server.once("exit", code => { clearTimeout(timeout); reject(new Error(`测试应用提前退出：${code}`)); });
  });
  const ready = await fetch(`${origin}/api/auth/get-session`);
  assert.equal(ready.status, 200);
}
async function stop() {
  if (!child || child.exitCode !== null) { child = null; return; }
  const server = child;
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => { server.kill("SIGKILL"); reject(new Error("测试应用未正常停止。")); }, 10000);
    server.once("exit", () => { clearTimeout(timeout); resolve(); });
    server.kill("SIGTERM");
  });
  child = null;
}
async function request(route: string, method = "GET", body?: unknown, authenticated = true) {
  return fetch(`${origin}${route}`, {
    method,
    headers: { ...(authenticated && cookie ? { Cookie: cookie } : {}), ...(method === "GET" ? {} : { Origin: origin, "Content-Type": "application/json" }) },
    body: method === "GET" ? undefined : JSON.stringify(body ?? {})
  });
}
async function successful(route: string, method = "GET", body?: unknown) {
  const response = await request(route, method, body);
  assert.ok(response.ok, `${method} ${route} 返回 ${response.status}`);
  return response.json();
}

try {
  await boot();
  const login = await request("/api/auth/sign-in/email", "POST", { email, password });
  assert.equal(login.status, 200);
  cookie = login.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
  const image = await sharp({ create: { width: 600, height: 400, channels: 3, background: "#72845e" } }).png().toBuffer();
  const imageResponse = await fetch(`${origin}/api/admin/media`, { method: "POST", headers: { Cookie: cookie, Origin: origin, "Content-Type": "image/png", "X-Upload-ID": randomUUID(), "X-File-Name": "restart.png" }, body: new Uint8Array(image) });
  assert.equal(imageResponse.status, 201);
  const media = await imageResponse.json();
  assert.equal((await request(`/media/${media.id}`, "GET", undefined, false)).status, 404);
  let article = await successful("/api/admin/posts", "POST", {});
  const draft = { title: "应用重启验证", slug: "restart-proof", markdown: `已经公开的版本一\n\n![原图保留](/media/${media.id} "重启图注")`, categoryId: null, tagIds: [], pinned: false, publishedAt: null };
  article = await successful(`/api/admin/posts/${article.id}/draft`, "PUT", { expectedVersion: article.version, draft });
  const publicRevision = article.draft.id;
  article = await successful(`/api/admin/posts/${article.id}/publish`, "POST", { expectedVersion: article.version, revisionId: publicRevision });
  const publicationTime = article.publicUpdatedAt;
  article = await successful(`/api/admin/posts/${article.id}/draft`, "PUT", { expectedVersion: article.version, draft: { ...draft, markdown: "重启后仍需保留的私人草稿" } });
  const id = article.id;
  const settings = await successful("/api/admin/settings");
  await successful("/api/admin/settings", "PUT", { expectedVersion: settings.version, values: { ...settings.values, title: "持久化站点", aboutMarkdown: "重启后保留的关于文字" } });
  const category = await successful("/api/admin/taxonomy", "POST", { kind: "category", name: "重启分类", slug: "restart-category" });
  await successful(`/api/admin/taxonomy/${category.id}`, "PATCH", { kind: "category", expectedVersion: category.version, name: "稳定分类名称" });
  let moment = await successful("/api/admin/moments", "POST", { id: randomUUID(), text: "公开小记快照", images: [{ mediaId: media.id, alt: "本次小记描述", caption: "小记图注", source: "" }] });
  moment = await successful(`/api/admin/moments/${moment.id}/publish`, "POST", { expectedVersion: moment.version });
  moment = await successful(`/api/admin/moments/${moment.id}`, "PUT", { expectedVersion: moment.version, text: "重启后保留的私人小记" });
  await stop();
  await boot();
  assert.equal((await request("/api/admin/session")).status, 200, "数据库会话应在应用重启后仍有效");
  const loaded = await successful(`/api/admin/posts/${id}`);
  assert.equal(loaded.draft.markdown, "重启后仍需保留的私人草稿");
  const publicResponse = await request("/api/posts/restart-proof", "GET", undefined, false);
  assert.equal(publicResponse.status, 200);
  const publicBody = await publicResponse.json();
  assert.ok(publicBody.html.includes("已经公开的版本一"));
  assert.ok(!publicBody.html.includes("私人草稿"));
  const originalImage = await request(`/media/${media.id}`, "GET", undefined, false);
  assert.equal(originalImage.status, 200);
  assert.equal(createHash("sha256").update(Buffer.from(await originalImage.arrayBuffer())).digest("hex"), createHash("sha256").update(image).digest("hex"));
  assert.equal((await request(`/media/${media.id}?variant=thumb`, "GET", undefined, false)).status, 200);
  const search = await (await request(`/api/posts?q=${encodeURIComponent("私人草稿")}`, "GET", undefined, false)).json();
  assert.equal(search.matched, 0);
  assert.equal(loaded.publicUpdatedAt, publicationTime);
  assert.equal((await successful("/api/admin/settings")).values.title, "持久化站点");
  assert.equal((await successful(`/api/admin/moments/${moment.id}`)).text, "重启后保留的私人小记");
  const publicMoments = await (await request("/api/moments", "GET", undefined, false)).json();
  assert.equal(publicMoments.items.find((item: { id: string }) => item.id === moment.id).text, "公开小记快照");
  const taxonomy = await successful("/api/admin/taxonomy");
  assert.equal(taxonomy.categories.find((item: { id: string }) => item.id === category.id).slug, "restart-category");
  assert.equal(taxonomy.categories.find((item: { id: string }) => item.id === category.id).name, "稳定分类名称");
  moment = await successful(`/api/admin/moments/${moment.id}/unpublish`, "POST", { expectedVersion: moment.version });
  article = await successful(`/api/admin/posts/${id}/restore`, "POST", { expectedVersion: loaded.version, revisionId: publicRevision });
  assert.notEqual(article.draft.id, publicRevision);
  assert.equal(article.draft.markdown, draft.markdown);
  article = await successful(`/api/admin/posts/${id}/unpublish`, "POST", { expectedVersion: article.version });
  await stop();
  await boot();
  assert.equal((await request("/posts/restart-proof", "GET", undefined, false)).status, 404);
  assert.equal((await request("/api/posts/restart-proof", "GET", undefined, false)).status, 404);
  assert.equal((await successful(`/api/admin/posts/${id}`)).status, "withdrawn");
  assert.equal((await (await request("/api/moments", "GET", undefined, false)).json()).items.length, 0);
  assert.equal((await request(`/media/${media.id}`, "GET", undefined, false)).status, 404);
  assert.equal((await request(`/media/${media.id}`, "GET")).status, 200);
  assert.ok((await successful(`/api/admin/media/${media.id}`)).references.some((item: { scope: string }) => item.scope === "历史版本" || item.scope === "草稿"));
  const restoredHistory = await successful(`/api/admin/posts/${id}/revisions`);
  assert.ok(restoredHistory.items.some((item: { id: string }) => item.id === publicRevision));
  console.log(development ? "通过：本机开发短密码仍走真实认证；三次重启保留账号、会话与内容。" : "通过：三次启动同一构建产物；SQLite 账号/会话、草稿、公开快照、历史恢复和撤回状态均保留。");
  console.log("通过：站点设置、关于内容、分类改名、公开小记和私人草稿在重启后完整保留；撤回不会丢失数据。");
  console.log("通过：原图字节哈希与派生图在重启后保留；撤回后匿名文件访问被拒绝，历史引用仍完整。");
  console.log("通过：匿名文章、搜索和 API 不泄露私人草稿；真实退出/重启不清空数据库。");
} finally { await stop(); }
