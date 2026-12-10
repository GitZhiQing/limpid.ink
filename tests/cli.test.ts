/// <reference types="vitest/globals" />
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import path from "node:path";
import { applyMigrations, openDatabase } from "../src/server/db";

it("本地管理员命令真实写入 SQLite，重复初始化不覆盖账号", () => {
  const root = path.resolve(".test-data"); if (!existsSync(root)) mkdirSync(root);
  const filename = path.join(mkdtempSync(path.join(root, "cli-")), "blog.sqlite");
  const initial = openDatabase(filename); applyMigrations(initial); initial.sqlite.close();
  const env = { ...process.env, APP_URL: "http://127.0.0.1:3000", DATABASE_PATH: filename, AUTH_SECRET: randomBytes(48).toString("base64url"), ADMIN_EMAIL: `owner-${randomBytes(6).toString("hex")}@example.test`, ADMIN_PASSWORD: randomBytes(24).toString("base64url") };
  const first = spawnSync(process.execPath, ["--import", "tsx", "scripts/admin.ts", "init"], { env, cwd: process.cwd(), encoding: "utf8" });
  expect(first.status).toBe(0); expect(first.stdout).toContain("管理员已写入 SQLite");
  expect(first.stdout + first.stderr).not.toContain(env.ADMIN_PASSWORD);
  const second = spawnSync(process.execPath, ["--import", "tsx", "scripts/admin.ts", "init"], { env, cwd: process.cwd(), encoding: "utf8" });
  expect(second.status).toBe(1);
  const context = openDatabase(filename);
  try { expect((context.sqlite.prepare("SELECT COUNT(*) AS n FROM admin_owner").get() as { n: number }).n).toBe(1); }
  finally { context.sqlite.close(); }
});
