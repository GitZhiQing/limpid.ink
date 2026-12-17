import { config as loadEnvironment, parse as parseEnvironment } from "dotenv";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { spawn } from "node:child_process";
import path from "node:path";
import { z } from "zod";
import { backupService, readBackupConfiguration } from "../src/server/backups";
import { readConfig } from "../src/server/config";
import { openReadonlyDatabase } from "../src/server/db";
import { adminOwner } from "../src/server/db/schema";
import { maintenanceService } from "../src/server/maintenance";
import { auditLabel } from "../src/lib/audit-labels";
import { planBackupRetention } from "../src/lib/backup";
import { AppError } from "../src/server/errors";
import { latestBuild } from "./build-cache";

const help = `完整备份与隔离恢复（不会覆盖现有数据或自动清理）

npm run backup:create -- --local             备份开发数据库、全媒体和有效配置
npm run backup:list -- --local               列出备份（列表不是完整校验）
npm run backup:verify -- --local --id ID      校验清单、文件、数据库及媒体
npm run backup:retention -- --local           仅列分层保留建议，绝不删除
npm run maintenance:check -- --local          只读检查站点数据和图片
npm run maintenance:audit -- --local --page 1 只读查看操作记录摘要
npm run backup:export -- --local --id ID --to "绝对新目录"
npm run restore:stage -- --local --id ID      恢复到独立目录并撤销复制的会话
npm run restore:stage -- --local --from "绝对备份目录"  原数据库/配置丢失时从完整副本恢复
npm run backup:verify -- --local --from "绝对备份目录"  独立校验导出或异地返回副本
npm run restore:plan -- --local --id 恢复ID   只输出切换与回滚计划
npm run restore:preview -- --local --id 恢复ID --port 3300

不带 --local 使用正式配置 .env.local；--local 使用 .env.development.local。
导出含私人内容、密码哈希与有效配置，只能复制到可信受保护位置。
恢复预览只绑定 127.0.0.1，并使用已有配套构建；不迁移或重置任何账号。
没有覆盖恢复、删除备份或永久媒体清理命令。`;

async function preview(env: Record<string, string>, port: number) {
  env.APP_URL = `http://127.0.0.1:${port}`;
  const local = env.LIMPID_LOCAL_DEVELOPMENT === "1";
  const cache = local ? latestBuild("local") : ".next";
  if (!cache || !existsSync(path.resolve(cache, "BUILD_ID"))) throw new AppError(400, "BUILD_REQUIRED", local ? "缺少本机构建，请先运行 npm run build:local。" : "缺少配套构建 .next，请先运行 npm run build。");
  readConfig({ ...env, NODE_ENV: "production" });
  console.log(`隔离恢复预览：http://127.0.0.1:${port}。原运行配置与数据不变；请使用原管理员密码重新登录。`);
  await new Promise<void>((resolve, reject) => {
    const childEnvironment: NodeJS.ProcessEnv = { ...process.env, ...env, LIMPID_DIST_DIR: cache, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1" };
    for (const key of ["AUTH_SECRET_FILE", "PROXY_SECRET_FILE", "ADMIN_PASSWORD", "ADMIN_PASSWORD_FILE"]) delete (childEnvironment as Record<string, string | undefined>)[key];
    const child = spawn(process.execPath, [path.resolve("node_modules/next/dist/bin/next"), "start", "--hostname", "127.0.0.1", "--port", String(port)], { cwd: process.cwd(), env: childEnvironment, stdio: "inherit" });
    const stop = () => child.kill("SIGTERM");
    const cleanup = () => { process.off("SIGINT", stop); process.off("SIGTERM", stop); };
    process.once("SIGINT", stop); process.once("SIGTERM", stop);
    child.once("error", () => { cleanup(); reject(new Error("preview")); });
    child.once("exit", code => { cleanup(); if (code === 0) resolve(); else reject(new AppError(503, "PREVIEW_FAILED", "隔离恢复预览未正常启动或退出；原运行数据未修改。")); });
  });
}
async function main() {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { local: { type: "boolean", default: false }, id: { type: "string" }, from: { type: "string" }, to: { type: "string" }, page: { type: "string" }, port: { type: "string" }, help: { type: "boolean" } }, strict: true });
  if (values.help || positionals[0] === "help") { console.log(help); return; }
  const action = z.enum(["create", "list", "verify", "retention", "export", "restore", "plan", "preview", "check", "audit"]).parse(positionals[0]);
  if (positionals.length !== 1) throw new AppError(400, "INVALID_COMMAND", "只允许一个操作，请使用 --help。");
  if (values.from && (!["verify", "restore"].includes(action) || !path.isAbsolute(values.from) || values.id)) throw new AppError(400, "INVALID_BACKUP_SOURCE", "--from 只用于校验/隔离恢复，需要绝对备份目录且不能同时传 --id。");
  if (["verify", "export", "restore", "plan", "preview"].includes(action) && !values.id && !values.from) throw new AppError(400, "BACKUP_ID_REQUIRED", "此操作需要 --id 或明确的 --from，不能猜测或自动选择备份。");
  if (action === "export" && (!values.to || !path.isAbsolute(values.to))) throw new AppError(400, "EXPORT_TARGET_REQUIRED", "导出需要 --to 指定绝对新目录。");
  const filename = path.resolve(values.local ? ".env.development.local" : ".env.local");
  let config;
  if (values.from) {
    // A supplied standalone backup owns its configuration. Never require the missing source
    // disk or mix the machine's unrelated .env into a disaster recovery operation.
    config = await readBackupConfiguration(values.from);
  } else {
    // Docker supplies runtime values and *_FILE secrets instead of shipping .env in the
    // image. Missing files are fine only when the explicit process config validates.
    if (existsSync(filename)) loadEnvironment({ path: filename, override: true, quiet: true });
    config = readConfig();
  }
  if (config.localDevelopment !== values.local) throw new AppError(403, "BACKUP_ENVIRONMENT_MISMATCH", "所选命令与配置环境不匹配。");
  // Only source-dependent operations open the DB. Recovery still works with a lost source.
  // A typo in create/check must not initialize an empty database or run migrations.
  const context = ["create", "check", "audit"].includes(action) ? openReadonlyDatabase(config.databasePath) : null;
  let previewEnv: Record<string, string> | undefined;
  try {
    const service = backupService(context, config);
    let result: unknown;
    if (action === "create") result = await service.create();
    if (action === "list") result = await service.list(z.coerce.number().int().positive().default(1).parse(values.page));
    if (action === "verify") result = values.from ? await service.verifyFrom(values.from) : await service.verify(values.id!);
    if (action === "retention") result = planBackupRetention(await service.allSummaries());
    if (action === "audit" && context) {
      const owner = context.db.select().from(adminOwner).get();
      if (!owner || owner.developmentOnly !== config.localDevelopment) throw new AppError(403, "ACCOUNT_ENVIRONMENT_MISMATCH", "没有匹配当前环境的作者账号。");
      const { items, page, pages, total } = maintenanceService(context).audits({ page: values.page }, owner.userId);
      result = { page, pages, total, items: items.map(({ createdAt, action, subject }) => ({ createdAt, action: auditLabel(action), subject })) };
    }
    if (action === "export") result = await service.exportTo(values.id!, values.to!);
    if (action === "restore") result = values.from ? await service.restoreFrom(values.from) : await service.restore(values.id!);
    if (action === "plan") result = await service.plan(values.id!);
    if (action === "check") result = await service.check();
    if (action === "preview") {
      const recovery = await service.recovery(values.id!);
      previewEnv = parseEnvironment(await readFile(recovery.runtimeConfig));
      // Use dedicated roots for work performed inside a recovery preview.
      previewEnv.BACKUP_ROOT = path.join(recovery.root, "backups");
      previewEnv.RESTORE_ROOT = path.join(recovery.root, "restore-checks");
    }
    if (result !== undefined) console.log(JSON.stringify(result, null, 2));
  } finally { context?.sqlite.close(); }
  if (previewEnv) await preview(previewEnv, z.coerce.number().int().min(1024).max(65535).default(3300).parse(values.port));
}
main().catch(error => {
  console.error(error instanceof AppError ? `${error.code}: ${error.message}` : error instanceof z.ZodError ? "参数无效，请使用 --help 查看命令。" : "备份或恢复操作失败，请检查所选配置、文件与磁盘；未覆盖运行数据，不输出查询或凭证。");
  process.exitCode = 1;
});
