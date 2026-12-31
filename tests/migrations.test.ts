/// <reference types="vitest/globals" />
import { randomBytes, randomUUID } from "node:crypto";
import path from "node:path";
import { scratch } from "./support/scratch";
import { initializeAdmin } from "../src/server/admin-account";
import { backupService } from "../src/server/backups";
import { readConfig } from "../src/server/config";
import { LEGACY_MIGRATIONS, LEGACY_V016_COUNT, applyMigrations, inspectMigrations, openDatabase, openReadonlyDatabase } from "../src/server/db";

const LEGACY_V016 = LEGACY_MIGRATIONS.slice(0, LEGACY_V016_COUNT);

function replaceMigrations(database: ReturnType<typeof openDatabase>, hashes: readonly string[]) {
  database.sqlite.prepare("DELETE FROM __drizzle_migrations").run();
  const insert = database.sqlite.prepare("INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)");
  hashes.forEach((hash, index) => insert.run(hash, index + 1));
}

it("全新数据库只应用单一基线，重复执行不重复迁移", () => {
  const database = openDatabase(path.join(scratch("baseline"), "blog.sqlite"));
  try {
    expect(applyMigrations(database)).toEqual({ adoptedLegacy: false });
    expect(inspectMigrations(database)).toEqual({ kind: "current", applied: 1, total: 1 });
    expect(database.sqlite.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name IN ('articles', 'comments', 'agent_keys') ORDER BY name").all()).toHaveLength(3);
    expect(applyMigrations(database)).toEqual({ adoptedLegacy: false });
    expect(database.sqlite.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get()).toEqual({ n: 1 });
  } finally { database.sqlite.close(); }
});

const hasWebsiteColumn = (database: ReturnType<typeof openDatabase>) =>
  (database.sqlite.pragma("table_info(comments)") as { name: string }[]).some(column => column.name === "website");

it("v0.16.0 旧库补齐评论网站列并登记基线，不改写已有内容", () => {
  const database = openDatabase(path.join(scratch("legacy-current"), "blog.sqlite"));
  try {
    applyMigrations(database);
    database.sqlite.exec("ALTER TABLE `comments` DROP COLUMN `website`");
    expect(hasWebsiteColumn(database)).toBe(false);
    database.sqlite.prepare("INSERT INTO categories (id, slug, name) VALUES ('legacy-cat', 'legacy', '旧分类')").run();
    replaceMigrations(database, LEGACY_V016);
    expect(inspectMigrations(database).kind).toBe("legacy");
    expect(applyMigrations(database)).toEqual({ adoptedLegacy: true });
    expect(inspectMigrations(database)).toEqual({ kind: "current", applied: 1, total: 1 });
    expect(hasWebsiteColumn(database)).toBe(true);
    expect(database.sqlite.prepare("SELECT id, slug, name FROM categories").all()).toEqual([{ id: "legacy-cat", slug: "legacy", name: "旧分类" }]);
    expect(database.sqlite.prepare("SELECT website FROM comments").all()).toEqual([]);
    expect(database.sqlite.prepare("SELECT hash, created_at FROM __drizzle_migrations").get()).toMatchObject({ hash: expect.stringMatching(/^[a-f0-9]{64}$/) });
  } finally { database.sqlite.close(); }
});

it("包含开发期 0015 迁移记录的 16 条旧库只登记基线", () => {
  const database = openDatabase(path.join(scratch("legacy-dev"), "blog.sqlite"));
  try {
    applyMigrations(database);
    database.sqlite.prepare("INSERT INTO rate_limits (key, window_start, count) VALUES ('legacy-key', 1, 2)").run();
    const schemaBefore = database.sqlite.prepare("SELECT type, name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").all();
    replaceMigrations(database, LEGACY_MIGRATIONS);
    expect(inspectMigrations(database).kind).toBe("legacy");
    expect(applyMigrations(database)).toEqual({ adoptedLegacy: true });
    expect(inspectMigrations(database)).toEqual({ kind: "current", applied: 1, total: 1 });
    expect(database.sqlite.prepare("SELECT key, count FROM rate_limits").all()).toEqual([{ key: "legacy-key", count: 2 }]);
    expect(database.sqlite.prepare("SELECT type, name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").all()).toEqual(schemaBefore);
  } finally { database.sqlite.close(); }
});

it("迁移前产生的 v0.16.0 旧库备份恢复到新版本时补齐列并登记基线", async () => {
  const root = scratch("legacy-backup");
  const database = openDatabase(path.join(root, "data", "blog.sqlite"));
  try {
    applyMigrations(database);
    database.sqlite.exec("ALTER TABLE `comments` DROP COLUMN `website`");
    database.sqlite.prepare("INSERT INTO categories (id, slug, name) VALUES ('legacy-cat', 'legacy', '旧分类')").run();
    replaceMigrations(database, LEGACY_V016);
    const actor = await initializeAdmin(database, { email: `legacy-${randomUUID()}@example.test`, password: randomBytes(24).toString("base64url") });
    const config = readConfig({ APP_URL: "http://127.0.0.1:3000", DATABASE_PATH: database.filename, AUTH_SECRET: randomBytes(48).toString("base64url"), BACKUP_ROOT: path.join(root, "backups"), RESTORE_ROOT: path.join(root, "restores") });
    const manager = backupService(database, config);
    const saved = await manager.create(actor);
    const staged = await manager.restore(saved.item.id);
    const copy = openReadonlyDatabase(staged.databasePath);
    try {
      expect(copy.sqlite.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get()).toEqual({ n: 1 });
      expect((copy.sqlite.pragma("table_info(comments)") as { name: string }[]).some(column => column.name === "website")).toBe(true);
      expect(copy.sqlite.prepare("SELECT id, slug, name FROM categories").all()).toEqual([{ id: "legacy-cat", slug: "legacy", name: "旧分类" }]);
    } finally { copy.sqlite.close(); }
    expect(staged.report.warnings.some(warning => warning.includes("已仅在隔离副本应用 1 个迁移"))).toBe(true);
  } finally { database.sqlite.close(); }
});

it("v0.16.0 之前的旧库提示先升级，不尝试应用基线", () => {
  const database = openDatabase(path.join(scratch("legacy-partial"), "blog.sqlite"));
  try {
    applyMigrations(database);
    replaceMigrations(database, LEGACY_MIGRATIONS.slice(0, 5));
    expect(inspectMigrations(database).kind).toBe("legacy-partial");
    expect(() => applyMigrations(database)).toThrow("请先升级到 v0.16.0");
    expect(database.sqlite.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get()).toEqual({ n: 5 });
  } finally { database.sqlite.close(); }
});

it("比当前镜像更新或迁移记录不一致的数据库被拒绝", () => {
  const database = openDatabase(path.join(scratch("migration-guard"), "blog.sqlite"));
  try {
    applyMigrations(database);
    const insert = database.sqlite.prepare("INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)");
    insert.run("future-hash", 9999999999999);
    expect(inspectMigrations(database).kind).toBe("newer");
    expect(() => applyMigrations(database)).toThrow("数据库比当前镜像更新");
    replaceMigrations(database, ["not-the-baseline"]);
    expect(inspectMigrations(database).kind).toBe("unknown");
    expect(() => applyMigrations(database)).toThrow("迁移记录与当前镜像不一致");
  } finally { database.sqlite.close(); }
});

it("没有迁移记录的已有表数据库不会被当成新库覆盖", () => {
  const database = openDatabase(path.join(scratch("unknown-tables"), "blog.sqlite"));
  try {
    database.sqlite.prepare("CREATE TABLE existing_data (id integer PRIMARY KEY)").run();
    expect(inspectMigrations(database).kind).toBe("fresh");
    expect(() => applyMigrations(database)).toThrow("已有未知表的数据库没有迁移记录");
  } finally { database.sqlite.close(); }
});
