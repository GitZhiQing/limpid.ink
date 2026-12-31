import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { readConfig } from "../src/server/config";
import { openDatabase, applyMigrations, inspectMigrations } from "../src/server/db";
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
    const state = inspectMigrations(context);
    if (state.kind === "newer") throw new Error("数据库比当前镜像更新；请使用配套镜像或先隔离恢复，不执行降级迁移。");
    if (state.kind === "legacy-partial") throw new Error("数据库来自 v0.16.0 之前的版本；请先升级到 v0.16.0，再升级当前镜像。");
    if (state.kind === "unknown") throw new Error("数据库迁移记录与当前镜像不一致；请核对版本并先完成备份，不会自动迁移。");
    if (state.kind === "fresh") {
      applyMigrations(context);
    } else if (state.kind === "pending" || state.kind === "legacy") {
      if (existed && state.applied > 0 && process.env.LIMPID_APPLY_MIGRATIONS !== "1") throw new Error("数据库需要迁移。请先停机并完成备份，显式开启 LIMPID_APPLY_MIGRATIONS=1；不会静默改表。");
      if (existed && state.applied > 0) { const backup = await backupService(context, config).create(); console.log(`迁移前完整备份已校验：${backup.item.id}`); }
      const result = applyMigrations(context);
      if (result.adoptedLegacy) console.log("已将旧版迁移记录登记为单一基线，并按需补齐评论网站列，未改写已有内容。");
    }
    if (context.sqlite.pragma("quick_check", { simple: true }) !== "ok") throw new Error("数据库检查失败。");
  } finally { context.sqlite.close(); }
  // Import the generated standalone server into this process: only one permanent Node app.
  await import(pathToFileURL(path.resolve("server.js")).href);
} catch (error) { console.error(error instanceof Error ? error.message : "容器启动检查失败。"); process.exitCode = 1; }
