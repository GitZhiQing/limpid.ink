import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { readConfig } from "../src/server/config";
import { openDatabase, applyMigrations } from "../src/server/db";
import { backupService } from "../src/server/backups";
import { buildInfo } from "../src/server/build-info";

try {
  const release = buildInfo();
  console.log(`Limpid.Ink ${release.version}${release.revision ? `（提交 ${release.revision}）` : ""}`);
  const config = readConfig();
  if (config.localDevelopment) throw new Error("容器上线禁止开发账号模式。");
  const existed = existsSync(config.databasePath);
  if (!existed && process.env.LIMPID_INITIALIZE_DATABASE !== "1") throw new Error("数据库不存在，拒绝创建空库。首次部署需显式开启 LIMPID_INITIALIZE_DATABASE=1；已有站点请核对数据卷或先隔离恢复。");
  const context = openDatabase(config.databasePath);
  try {
    const owner = context.sqlite.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name='admin_owner'").get();
    if (owner && (context.sqlite.prepare("SELECT development_only FROM admin_owner").get() as { development_only: number } | undefined)?.development_only) throw new Error("开发管理员数据库不能用于容器上线。");
    const journal = JSON.parse(readFileSync(path.resolve("drizzle/meta/_journal.json"), "utf8"));
    const migrated = context.sqlite.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name='__drizzle_migrations'").get();
    const count = migrated ? (context.sqlite.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get() as { n: number }).n : 0;
    if (count > journal.entries.length) throw new Error("数据库比当前镜像更新；请使用配套镜像或先隔离恢复，不执行降级迁移。");
    if (count < journal.entries.length) {
      if (existed && count > 0 && process.env.LIMPID_APPLY_MIGRATIONS !== "1") throw new Error("数据库需要迁移。请先停机并完成备份，显式开启 LIMPID_APPLY_MIGRATIONS=1；不会静默改表。");
      if (existed && count > 0) { const backup = await backupService(context, config).create(); console.log(`迁移前完整备份已校验：${backup.item.id}`); }
      if (existed && count === 0 && context.sqlite.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().length) throw new Error("已有未知表的数据库没有迁移记录，不初始化或覆盖。");
      applyMigrations(context);
    }
    if (context.sqlite.pragma("quick_check", { simple: true }) !== "ok") throw new Error("数据库检查失败。");
  } finally { context.sqlite.close(); }
  // Import the generated standalone server into this process: only one permanent Node app.
  await import(pathToFileURL(path.resolve("server.js")).href);
} catch (error) { console.error(error instanceof Error ? error.message : "容器启动检查失败。"); process.exitCode = 1; }
