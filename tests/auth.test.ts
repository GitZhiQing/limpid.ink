/// <reference types="vitest/globals" />
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { scratch } from "./support/scratch";
import { createAuthentication, requireAdmin, type Authentication } from "../src/server/auth";
import { initializeAdmin, resetAdminPassword, ensureDevelopmentAdmin } from "../src/server/admin-account";
import { openDatabase, applyMigrations, type DatabaseContext } from "../src/server/db";
import { readConfig } from "../src/server/config";
import { limitRequest } from "../src/server/rate-limit";
import { checkWriteOrigin, readJson } from "../src/server/http";

const password = randomBytes(24).toString("base64url");
const email = `owner-${randomBytes(6).toString("hex")}@example.test`;
let context: DatabaseContext;
let auth: Authentication;
let filename: string;
let cookie: string;
const config = readConfig({ APP_URL: "http://127.0.0.1:3000", AUTH_SECRET: randomBytes(48).toString("base64url"), DATABASE_PATH: "unused-by-factory" });

function request(action: string, body: unknown) {
  return new Request(`${config.origin}/api/auth/${action}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: config.origin }, body: JSON.stringify(body) });
}

beforeAll(async () => {
  filename = path.join(scratch("auth"), "blog.sqlite");
  context = openDatabase(filename);
  applyMigrations(context);
  auth = createAuthentication(context, config);
  await initializeAdmin(context, { email, password });
});
afterAll(() => context.sqlite.close());

describe("真实 SQLite 管理员认证", () => {
  it("启用外键、WAL，密码不以明文存储", () => {
    expect(context.sqlite.pragma("foreign_keys", { simple: true })).toBe(1);
    expect(context.sqlite.pragma("journal_mode", { simple: true })).toBe("wal");
    const row = context.sqlite.prepare("SELECT password FROM accounts").get() as { password: string };
    expect(row.password).not.toBe(password);
    expect(row.password.length).toBeGreaterThan(40);
  });
  it("拒绝匿名访问和重复管理员初始化", async () => {
    await expect(requireAdmin(new Headers(), auth, context)).rejects.toMatchObject({ status: 401 });
    await expect(initializeAdmin(context, { email, password })).rejects.toMatchObject({ status: 409 });
  });
  it("伪造会话 cookie 不能绕过数据库鉴权", async () => {
    await expect(requireAdmin(new Headers({ cookie: "better-auth.session_token=forged" }), auth, context)).rejects.toMatchObject({ status: 401 });
  });
  it("关闭公开注册，拒绝错误密码", async () => {
    const signup = await auth.handler(request("sign-up/email", { email: "other@example.test", password, name: "Other" }));
    expect(signup.status).toBeGreaterThanOrEqual(400);
    const invalid = await auth.handler(request("sign-in/email", { email, password: `${password}-wrong` }));
    expect(invalid.status).toBe(401);
  });
  it("真实登录写入会话并设置 HttpOnly / SameSite cookie", async () => {
    const response = await auth.handler(request("sign-in/email", { email, password }));
    expect(response.status).toBe(200);
    const setCookies = response.headers.getSetCookie();
    expect(setCookies.join(";")).toMatch(/httponly/i);
    expect(setCookies.join(";")).toMatch(/samesite=lax/i);
    cookie = setCookies.map(value => value.split(";")[0]).join("; ");
    const identity = await requireAdmin(new Headers({ cookie }), auth, context);
    expect(identity.user.email).toBe(email);
    expect((context.sqlite.prepare("SELECT COUNT(*) AS n FROM sessions").get() as { n: number }).n).toBe(1);
  });
  it("另一 Node 进程可读取已提交账号和会话；重新打开数据库后仍可鉴权", async () => {
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", "import Database from 'better-sqlite3'; const db = new Database(process.argv[1], {readonly:true}); console.log(JSON.stringify({users: db.prepare('SELECT COUNT(*) AS n FROM users').get().n, sessions: db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n})); db.close();", filename], { encoding: "utf8", cwd: process.cwd() });
    expect(child.status).toBe(0);
    expect(JSON.parse(child.stdout)).toEqual({ users: 1, sessions: 1 });
    context.sqlite.close();
    context = openDatabase(filename);
    auth = createAuthentication(context, config);
    expect((await requireAdmin(new Headers({ cookie }), auth, context)).user.email).toBe(email);
  });
  it("恢复登录使用库的密码实现，并立即撤销旧会话", async () => {
    const replacement = randomBytes(24).toString("base64url");
    await resetAdminPassword(context, { email, password: replacement });
    await expect(requireAdmin(new Headers({ cookie }), auth, context)).rejects.toMatchObject({ status: 401 });
    expect((await auth.handler(request("sign-in/email", { email, password }))).status).toBe(401);
    expect((await auth.handler(request("sign-in/email", { email, password: replacement }))).status).toBe(200);
  });
  it("限流保存到数据库，重新打开连接也不能绕过", () => {
    limitRequest(context, "test:login", 1, 60000);
    const second = openDatabase(filename);
    try { expect(() => limitRequest(second, "test:login", 1, 60000)).toThrowError("请求过于频繁"); }
    finally { second.sqlite.close(); }
  });
  it("拒绝异源写入、无效 JSON 与超限请求", async () => {
    expect(() => checkWriteOrigin(new Request(`${config.origin}/api/admin/posts`, { headers: { Origin: "https://evil.example" } }), config.origin)).toThrow();
    const bad = new Request(config.origin, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{" });
    await expect(readJson(bad)).rejects.toMatchObject({ status: 400 });
    const large = new Request(config.origin, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "a".repeat(100) }) });
    await expect(readJson(large, 20)).rejects.toMatchObject({ status: 413 });
  });
});

describe("固定开发账号的真实认证与环境隔离", () => {
  let development: DatabaseContext;
  let developmentAuth: Authentication;
  let localConfig: ReturnType<typeof readConfig>;
  let localCookie: string;
  const localEmail = `developer-${randomBytes(5).toString("hex")}@example.test`;
  const localPassword = randomBytes(4).toString("hex");
  // Development accounts may only live under data/development/ (readConfig enforces it), so this one
  // database cannot go to the scratch directory; it is removed again when the tests finish.
  let localDirectory: string;
  beforeAll(async () => {
    const directory = path.resolve("data/development");
    if (!existsSync(directory)) mkdirSync(directory, { recursive: true });
    localDirectory = mkdtempSync(path.join(directory, "auth-check-"));
    const localFilename = path.join(localDirectory, "blog.sqlite");
    localConfig = readConfig({
      APP_URL: "http://127.0.0.1:3000", DATABASE_PATH: localFilename,
      AUTH_SECRET: randomBytes(48).toString("base64url"), LIMPID_LOCAL_DEVELOPMENT: "1", NODE_ENV: "production"
    });
    development = openDatabase(localFilename); applyMigrations(development);
    await ensureDevelopmentAdmin(development, localConfig, { email: localEmail, password: localPassword });
    developmentAuth = createAuthentication(development, localConfig);
  });
  afterAll(() => { development.sqlite.close(); rmSync(localDirectory, { recursive: true, force: true }); });

  function signIn(passwordValue = localPassword) {
    return developmentAuth.handler(new Request(`${localConfig.origin}/api/auth/sign-in/email`, {
      method: "POST", headers: { "Content-Type": "application/json", Origin: localConfig.origin },
      body: JSON.stringify({ email: localEmail, password: passwordValue })
    }));
  }
  it("短开发密码使用库的哈希，且有持久化开发专用标记", () => {
    const stored = development.sqlite.prepare("SELECT password FROM accounts").get() as { password: string };
    expect(stored.password).not.toBe(localPassword);
    expect((development.sqlite.prepare("SELECT development_only AS flag FROM admin_owner").get() as { flag: number }).flag).toBe(1);
  });
  it("普通管理员初始化仍拒绝开发短密码", async () => {
    await expect(initializeAdmin(development, { email: localEmail, password: localPassword })).rejects.toThrow();
  });
  it("真实登录得到数据库会话，错误密码不会登录", async () => {
    expect((await signIn(`${localPassword}-wrong`)).status).toBe(401);
    const response = await signIn(); expect(response.status).toBe(200);
    localCookie = response.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
    expect((await requireAdmin(new Headers({ cookie: localCookie }), developmentAuth, development)).user.email).toBe(localEmail);
  });
  it("重复初始化复用账号，不重置现有会话或内容", async () => {
    const before = development.sqlite.prepare("SELECT COUNT(*) AS n FROM audit_log").get() as { n: number };
    expect((await ensureDevelopmentAdmin(development, localConfig, { email: localEmail, password: localPassword })).created).toBe(false);
    expect((development.sqlite.prepare("SELECT COUNT(*) AS n FROM audit_log").get() as { n: number }).n).toBe(before.n);
    expect((await requireAdmin(new Headers({ cookie: localCookie }), developmentAuth, development)).user.email).toBe(localEmail);
    await expect(ensureDevelopmentAdmin(development, localConfig, { email: localEmail, password: `${localPassword}-different` })).rejects.toMatchObject({ status: 409 });
    expect((await signIn()).status).toBe(200);
  });
  it("重开数据库后开发账号和旧会话仍可用", async () => {
    const file = development.filename; development.sqlite.close(); development = openDatabase(file);
    developmentAuth = createAuthentication(development, localConfig);
    expect((await requireAdmin(new Headers({ cookie: localCookie }), developmentAuth, development)).user.email).toBe(localEmail);
  });
  it("开发服务器重新加载路由模块后，复用的认证实例仍保留开发环境标记", async () => {
    vi.resetModules();
    const reloaded = await import("../src/server/auth");
    expect(reloaded.requireAdmin).not.toBe(requireAdmin);
    const identity = await reloaded.requireAdmin(new Headers({ cookie: localCookie }), developmentAuth, development);
    expect(identity.user.email).toBe(localEmail);
  });
  it("正式模式即使误读开发数据库也拒绝创建认证实例", () => {
    expect(() => createAuthentication(development, { ...localConfig, localDevelopment: false })).toThrow("不能混用");
  });
  it("开发初始化不能覆盖另一数据库中的正式管理员", async () => {
    await expect(ensureDevelopmentAdmin(context, localConfig, { email: localEmail, password: localPassword })).rejects.toMatchObject({ status: 403 });
    expect(() => createAuthentication(context, localConfig)).toThrow("不能混用");
    expect((context.sqlite.prepare("SELECT development_only AS flag FROM admin_owner").get() as { flag: number }).flag).toBe(0);
  });
});
