/// <reference types="vitest/globals" />
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import path from "node:path";
import { accountService } from "../src/server/account";
import { initializeAdmin } from "../src/server/admin-account";
import { createAuthentication, requireAdmin, type Authentication } from "../src/server/auth";
import { readConfig } from "../src/server/config";
import { applyMigrations, openDatabase, type DatabaseContext } from "../src/server/db";

const testRoot = path.resolve(".test-data");
const config = readConfig({ APP_URL: "http://127.0.0.1:3000", AUTH_SECRET: randomBytes(48).toString("base64url"), DATABASE_PATH: "unused-by-factory" });
let context: DatabaseContext, auth: Authentication, ownerId: string;
const email = "owner@example.test", password = randomBytes(24).toString("base64url");

async function signIn(address: string, secret: string) {
  const response = await auth.handler(new Request(`${config.origin}/api/auth/sign-in/email`, { method: "POST", headers: { "Content-Type": "application/json", Origin: config.origin }, body: JSON.stringify({ email: address, password: secret }) }));
  return { status: response.status, cookie: response.headers.getSetCookie().map(value => value.split(";")[0]).join("; ") };
}
const sessionOf = async (cookie: string) => requireAdmin(new Headers({ cookie }), auth, context);
const audits = () => context.sqlite.prepare("SELECT action, details FROM audit_log WHERE action LIKE 'admin.%-change' ORDER BY created_at").all() as { action: string; details: string }[];

beforeEach(async () => {
  if (!existsSync(testRoot)) mkdirSync(testRoot);
  context = openDatabase(path.join(mkdtempSync(path.join(testRoot, "account-")), "blog.sqlite"));
  applyMigrations(context);
  ownerId = await initializeAdmin(context, { email, password });
  auth = createAuthentication(context, config);
});
afterEach(() => context.sqlite.close());

describe("后台账号页修改邮箱和密码", () => {
  it("凭当前密码修改登录邮箱：保留当前会话，其他设备退出，新邮箱可登录", async () => {
    const current = await signIn(email, password), other = await signIn(email, password);
    const { session } = await sessionOf(current.cookie);
    const result = await accountService(context).change({ action: "email", email: "New@Example.TEST", currentPassword: password }, ownerId, session.id);
    expect(result).toEqual({ email: "new@example.test", otherSessionsRevoked: 1 });
    expect((await sessionOf(current.cookie)).user.email).toBe("new@example.test");
    await expect(sessionOf(other.cookie)).rejects.toMatchObject({ status: 401 });
    expect((await signIn(email, password)).status).toBe(401);
    expect((await signIn("new@example.test", password)).status).toBe(200);
    expect(audits()).toEqual([{ action: "admin.email-change", details: JSON.stringify({ sessionsRevoked: 1 }) }]);
  });
  it("凭当前密码修改密码：旧密码失效，其他设备退出，当前设备保持登录", async () => {
    const current = await signIn(email, password), other = await signIn(email, password);
    const { session } = await sessionOf(current.cookie);
    const replacement = randomBytes(24).toString("base64url");
    expect((await accountService(context).change({ action: "password", password: replacement, currentPassword: password }, ownerId, session.id)).otherSessionsRevoked).toBe(1);
    expect((await sessionOf(current.cookie)).user.id).toBe(ownerId);
    await expect(sessionOf(other.cookie)).rejects.toMatchObject({ status: 401 });
    expect((await signIn(email, password)).status).toBe(401);
    expect((await signIn(email, replacement)).status).toBe(200);
    expect(context.sqlite.prepare("SELECT password FROM accounts").get()).not.toEqual({ password: replacement });
  });
  it("当前密码错误、邮箱未变、规则不符或非博主时不修改任何东西", async () => {
    const service = accountService(context);
    await expect(service.change({ action: "email", email: "new@example.test", currentPassword: "wrong-password" }, ownerId, "s")).rejects.toMatchObject({ status: 403, code: "WRONG_PASSWORD" });
    await expect(service.change({ action: "email", email: "OWNER@example.test", currentPassword: password }, ownerId, "s")).rejects.toMatchObject({ status: 400, code: "EMAIL_UNCHANGED" });
    await expect(service.change({ action: "password", password: "short", currentPassword: password }, ownerId, "s")).rejects.toBeTruthy();
    await expect(service.change({ action: "password", password: "x".repeat(12), currentPassword: password, extra: 1 }, ownerId, "s")).rejects.toBeTruthy();
    await expect(service.change({ action: "email", email: "new@example.test", currentPassword: password }, "someone-else", "s")).rejects.toMatchObject({ status: 403 });
    expect(service.read(ownerId)).toEqual({ email });
    expect((await signIn(email, password)).status).toBe(200);
    expect(audits()).toEqual([]);
  });
});
