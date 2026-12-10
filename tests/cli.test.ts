/// <reference types="vitest/globals" />
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import path from "node:path";
import { verifyPassword } from "better-auth/crypto";
import { applyMigrations, openDatabase } from "../src/server/db";
import { initializeAdmin } from "../src/server/admin-account";

const root = path.resolve(".test-data");
function admin(args: string[], env: Record<string, string>) {
  return spawnSync(process.execPath, ["--import", "tsx", "scripts/admin.ts", ...args], { env: { ...process.env, APP_URL: "http://127.0.0.1:3000", AUTH_SECRET: randomBytes(48).toString("base64url"), ...env }, cwd: process.cwd(), encoding: "utf8" });
}

it("服务器端只保留重设密码：真实写入 SQLite 并撤销会话，不回显密码", async () => {
  if (!existsSync(root)) mkdirSync(root);
  const filename = path.join(mkdtempSync(path.join(root, "cli-")), "blog.sqlite");
  const email = `owner-${randomBytes(6).toString("hex")}@example.test`;
  const initial = openDatabase(filename); applyMigrations(initial);
  await initializeAdmin(initial, { email, password: randomBytes(24).toString("base64url") });
  initial.sqlite.prepare("INSERT INTO sessions (id, token, user_id, expires_at, created_at, updated_at) SELECT 'old-session', 'old-token', id, 4102444800000, 0, 0 FROM users").run();
  initial.sqlite.close();
  const password = randomBytes(24).toString("base64url");
  const reset = admin(["reset"], { DATABASE_PATH: filename, ADMIN_EMAIL: email, ADMIN_PASSWORD: password, ADMIN_RESET_CONFIRM: "reset" });
  expect(reset.status).toBe(0); expect(reset.stdout).toContain("管理员密码已恢复");
  expect(reset.stdout + reset.stderr).not.toContain(password);
  const context = openDatabase(filename);
  try {
    const stored = context.sqlite.prepare("SELECT password FROM accounts").get() as { password: string };
    expect(await verifyPassword({ hash: stored.password, password })).toBe(true);
    expect((context.sqlite.prepare("SELECT count(*) AS n FROM sessions").get() as { n: number }).n).toBe(0);
  } finally { context.sqlite.close(); }
});

it("init 已移到网页：给出去向而不是静默失败；数据库路径写错时不建空库", () => {
  if (!existsSync(root)) mkdirSync(root);
  const moved = admin(["init"], { DATABASE_PATH: path.join(root, "never-created", "blog.sqlite") });
  expect(moved.status).toBe(1); expect(moved.stderr).toContain("/admin");
  const missing = path.join(mkdtempSync(path.join(root, "cli-missing-")), "blog.sqlite");
  const reset = admin(["reset"], { DATABASE_PATH: missing, ADMIN_EMAIL: "owner@example.test", ADMIN_PASSWORD: randomBytes(24).toString("base64url"), ADMIN_RESET_CONFIRM: "reset" });
  expect(reset.status).toBe(1); expect(reset.stderr).toContain("找不到数据库文件");
  expect(existsSync(missing)).toBe(false);
});
