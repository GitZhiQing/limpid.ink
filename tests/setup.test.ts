/// <reference types="vitest/globals" />
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import path from "node:path";
import { hasAdministrator, setupAdministrator } from "../src/server/admin-account";
import { createAuthentication, requireAdmin } from "../src/server/auth";
import { readConfig } from "../src/server/config";
import { applyMigrations, openDatabase, type DatabaseContext } from "../src/server/db";
import { setupSchema } from "../src/lib/account";

const testRoot = path.resolve(".test-data");
const config = readConfig({ APP_URL: "http://127.0.0.1:3000", AUTH_SECRET: randomBytes(48).toString("base64url"), DATABASE_PATH: "unused-by-factory" });
let context: DatabaseContext;
beforeEach(() => {
  if (!existsSync(testRoot)) mkdirSync(testRoot);
  context = openDatabase(path.join(mkdtempSync(path.join(testRoot, "setup-")), "blog.sqlite"));
  applyMigrations(context);
});
afterEach(() => context.sqlite.close());

describe("首次启动在网页上创建博主账号", () => {
  it("空站点可以创建唯一账号，之后即可正常登录", async () => {
    const password = randomBytes(24).toString("base64url");
    expect(hasAdministrator(context)).toBe(false);
    await setupAdministrator(context, config, { email: "Owner@Example.TEST", password });
    expect(hasAdministrator(context)).toBe(true);
    const owner = context.sqlite.prepare("SELECT u.email, o.development_only AS dev FROM admin_owner o JOIN users u ON u.id = o.user_id").get() as { email: string; dev: number };
    expect(owner).toEqual({ email: "owner@example.test", dev: 0 });
    expect((context.sqlite.prepare("SELECT action FROM audit_log").get() as { action: string }).action).toBe("admin.initialize");
    const auth = createAuthentication(context, config);
    const response = await auth.handler(new Request(`${config.origin}/api/auth/sign-in/email`, { method: "POST", headers: { "Content-Type": "application/json", Origin: config.origin }, body: JSON.stringify({ email: "owner@example.test", password }) }));
    expect(response.status).toBe(200);
    const cookie = response.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
    expect((await requireAdmin(new Headers({ cookie }), auth, context)).user.email).toBe("owner@example.test");
  });
  it("账号创建后不能再次创建或覆盖，同时提交也只成功一个", async () => {
    const attempts = await Promise.allSettled(Array.from({ length: 4 }, (_, index) => setupAdministrator(context, config, { email: `owner-${index}@example.test`, password: randomBytes(24).toString("base64url") })));
    expect(attempts.filter(item => item.status === "fulfilled")).toHaveLength(1);
    for (const failure of attempts.filter(item => item.status === "rejected")) expect((failure as PromiseRejectedResult).reason).toMatchObject({ status: 409 });
    await expect(setupAdministrator(context, config, { email: "late@example.test", password: randomBytes(24).toString("base64url") })).rejects.toMatchObject({ status: 409 });
    expect((context.sqlite.prepare("SELECT count(*) AS n FROM users").get() as { n: number }).n).toBe(1);
  });
  it("本机开发配置下创建的是开发账号，不会混成正式账号", async () => {
    const development = { ...config, localDevelopment: true };
    await setupAdministrator(context, development, { email: "dev@example.test", password: randomBytes(24).toString("base64url") });
    expect((context.sqlite.prepare("SELECT development_only AS dev FROM admin_owner").get() as { dev: number }).dev).toBe(1);
  });
  it("网页表单与服务端使用同一套邮箱和密码规则", async () => {
    expect(setupSchema.safeParse({ email: "owner@example.test", password: "short" }).success).toBe(false);
    expect(setupSchema.safeParse({ email: "not-an-email", password: "x".repeat(12) }).success).toBe(false);
    expect(setupSchema.safeParse({ email: "owner@example.test", password: "x".repeat(129) }).success).toBe(false);
    expect(setupSchema.safeParse({ email: "owner@example.test", password: "x".repeat(12), name: "extra" }).success).toBe(false);
    await expect(setupAdministrator(context, config, { email: "owner@example.test", password: "short" })).rejects.toBeTruthy();
    expect(hasAdministrator(context)).toBe(false);
  });
});
