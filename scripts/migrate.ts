import "./env";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { readConfig } from "../src/server/config";
import { applyMigrations, openDatabase } from "../src/server/db";
import { backupService } from "../src/server/backups";
import { runExclusively } from "./app-lock";

// Schema changes must never run beside the live app.
runExclusively("docker compose --env-file deploy/compose.env -f deploy/compose.yaml run --rm app node ops/migrate.mjs");
const config = readConfig();
const existed = existsSync(config.databasePath);
const context = openDatabase(config.databasePath);
try {
  if (existed) {
    const backupDirectory = path.join(path.dirname(config.databasePath), "migration-backups");
    if (!existsSync(backupDirectory)) mkdirSync(backupDirectory, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const backup = path.join(backupDirectory, `before-migration-${stamp}.sqlite`);
    await context.sqlite.backup(backup);
    console.log(`迁移前已生成 SQLite 在线快照：${backup}`);
    const hasMedia = context.sqlite.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name='media'").get();
    if (hasMedia) { const complete = await backupService(context, config).create(); console.log(`迁移前完整备份校验通过：${complete.item.id}`); }
  }
  const migration = applyMigrations(context);
  if (migration.adoptedLegacy) console.log("已将旧版迁移记录登记为单一基线，并按需补齐评论网站列，未改写已有内容。");
  console.log("已应用已生成的迁移；SQLite 完整性检查通过。未填充示例内容。");
  console.log(`SQLite 引擎：${(context.sqlite.prepare("SELECT sqlite_version() AS version").get() as { version: string }).version}`);
} finally {
  context.sqlite.close();
}
