import "./env";
import { emitKeypressEvents, createInterface } from "node:readline";
import { stdin, stdout } from "node:process";
import { z } from "zod";
import { readConfig } from "../src/server/config";
import { openDatabase, applyMigrations } from "../src/server/db";
import { resetAdminPassword, ensureDevelopmentAdmin } from "../src/server/admin-account";
import { config as loadEnvironment } from "dotenv";
import { spawn } from "node:child_process";
import { existsSync, lstatSync, readFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { AppError } from "../src/server/errors";
import { backupService } from "../src/server/backups";
import { ensureBuild, latestBuild } from "./build-cache";

async function prompt(question: string) {
  if (!stdin.isTTY) throw new AppError(400, "INPUT_REQUIRED", "非交互环境需要通过 ADMIN_EMAIL、ADMIN_PASSWORD_FILE（或 ADMIN_PASSWORD）和 ADMIN_RESET_CONFIRM=reset 提供输入；不要把密码写入项目文件。");
  const interface_ = createInterface({ input: stdin, output: stdout });
  try {
    return await new Promise<string>(resolve => interface_.question(question, resolve));
  } finally {
    interface_.close();
  }
}

async function hiddenPassword() {
  if (!stdin.isTTY || !stdin.setRawMode) throw new AppError(400, "TTY_REQUIRED", "当前终端不支持隐藏密码输入，请使用可信终端，或通过 ADMIN_PASSWORD_FILE 提供密码。");
  stdout.write("新密码（12–128 个字符，输入不回显）：");
  emitKeypressEvents(stdin);
  stdin.setRawMode(true);
  stdin.resume();
  return new Promise<string>((resolve, reject) => {
    let value = "";
    const cleanup = () => {
      stdin.off("keypress", listener);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write("\n");
    };
    const listener = (character: string, key: { name?: string; ctrl?: boolean }) => {
      if (key.ctrl && key.name === "c") { cleanup(); reject(new AppError(400, "CANCELLED", "操作已取消，账号未修改。")); return; }
      if (key.name === "return") { cleanup(); resolve(value); return; }
      if (key.name === "backspace") { value = Array.from(value).slice(0, -1).join(""); return; }
      if (character && !key.ctrl && !["escape", "tab"].includes(key.name ?? "")) value += character;
    };
    stdin.on("keypress", listener);
  });
}

async function runNext(arguments_: string[], distDir: string) {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, [path.resolve("node_modules/next/dist/bin/next"), ...arguments_], {
      cwd: process.cwd(),
      env: { ...process.env, NODE_ENV: "production", LIMPID_DIST_DIR: distDir, NEXT_TELEMETRY_DISABLED: process.env.NEXT_TELEMETRY_DISABLED ?? "1" },
      stdio: "inherit"
    });
    const interrupt = () => child.kill("SIGINT");
    const terminate = () => child.kill("SIGTERM");
    process.once("SIGINT", interrupt); process.once("SIGTERM", terminate);
    const cleanup = () => { process.off("SIGINT", interrupt); process.off("SIGTERM", terminate); };
    child.once("error", () => { cleanup(); reject(new AppError(500, "LOCAL_START_FAILED", "无法运行本地应用。")); });
    child.once("exit", code => {
      cleanup();
      if (code === 0) resolve(); else reject(new AppError(500, "LOCAL_START_FAILED", "本地应用未正常完成，请查看上方运行信息。"));
    });
  });
}

async function runLocalDevelopment() {
  const filename = path.resolve(".env.development.local");
  if (!existsSync(filename)) throw new AppError(400, "DEVELOPMENT_CONFIG_REQUIRED", "请先创建 .env.development.local 开发配置。");
  const loaded = loadEnvironment({ path: filename, override: true, quiet: true });
  if (loaded.error) throw new AppError(400, "INVALID_DEVELOPMENT_CONFIG", "无法读取本地开发配置。");
  const config = readConfig();
  if (!config.localDevelopment) throw new AppError(403, "DEVELOPMENT_ONLY", "开发配置必须显式开启本机开发模式。");
  const input = z.object({ email: z.email(), password: z.string().min(6).max(128) }).parse({
    email: process.env.LOCAL_ADMIN_EMAIL, password: process.env.LOCAL_ADMIN_PASSWORD
  });
  const existed = existsSync(config.databasePath);
  const context = openDatabase(config.databasePath);
  try {
    if (existed) {
      const directory = path.join(path.dirname(config.databasePath), "migration-backups");
      if (!existsSync(directory)) mkdirSync(directory, { recursive: true });
      await context.sqlite.backup(path.join(directory, `before-local-migration-${new Date().toISOString().replace(/[:.]/g, "-")}.sqlite`));
      const journal = JSON.parse(readFileSync(path.resolve("drizzle/meta/_journal.json"), "utf8"));
      const applied = context.sqlite.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name='__drizzle_migrations'").get();
      const count = applied ? (context.sqlite.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get() as { n: number }).n : 0;
      if (count > 0 && count < journal.entries.length && context.sqlite.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name='media'").get()) {
        const backup = await backupService(context, config).create(); console.log(`开发迁移前完整备份已校验：${backup.item.id}`);
      }
    }
    applyMigrations(context);
    const result = await ensureDevelopmentAdmin(context, config, input);
    console.log(result.created ? "开发管理员已写入独立 SQLite。正式账号和内容未覆盖。" : "复用已有开发管理员；账号、会话和内容未重置。");
  } finally { context.sqlite.close(); }
  const build = process.argv.includes("--build");
  const serve = process.argv.includes("--serve");
  if (build && serve) throw new AppError(400, "INVALID_COMMAND", "请分别运行本地构建与本地预览命令。");
  if (build) {
    // Builds are kept by source fingerprint: unchanged sources reuse the last build, and a new build
    // goes to its own directory, so a preview still serving the old one is never in the way.
    await ensureBuild("local", { LIMPID_LOCAL_DEVELOPMENT: "1" });
  }
  if (serve) {
    const directory = latestBuild("local");
    if (!directory) throw new AppError(400, "LOCAL_BUILD_REQUIRED", "请先运行 npm run build:local。");
    const port = new URL(config.origin).port || "3000";
    await runNext(["start", "--hostname", "127.0.0.1", "--port", port], directory);
  }
}

async function main() {
  const mode = process.argv[2];
  if (mode === "dev") return runLocalDevelopment();
  // The owner account is created in the browser on first start (/admin/setup); only recovery stays here.
  if (mode === "init") throw new AppError(400, "INIT_MOVED", "博主账号改为在网页上创建：启动站点后访问 /admin，首次进入会要求注册。");
  if (mode !== "reset") throw new AppError(400, "INVALID_COMMAND", "请使用 npm run admin:reset（忘记密码时重设）或 npm run admin:dev。");
  const email = (process.env.ADMIN_EMAIL ?? await prompt("管理员邮箱：")).trim().toLowerCase();
  const passwordFile = process.env.ADMIN_PASSWORD_FILE;
  if (passwordFile) { const info = lstatSync(passwordFile); if (!info.isFile() || info.isSymbolicLink() || info.size > 1024) throw new AppError(400, "INVALID_PASSWORD_FILE", "密码文件无效：需要不超过 1 KB 的普通文件。"); }
  const password = passwordFile ? readFileSync(passwordFile, "utf8").replace(/\r?\n$/, "") : process.env.ADMIN_PASSWORD ?? await hiddenPassword();
  if (!process.env.ADMIN_PASSWORD && !passwordFile) {
    const repeated = await hiddenPassword();
    if (repeated !== password) throw new AppError(400, "PASSWORD_MISMATCH", "两次密码输入不一致，未修改账号。");
  }
  const confirmation = process.env.ADMIN_RESET_CONFIRM ?? await prompt("恢复会立即撤销所有管理员会话。输入 reset 确认：");
  if (confirmation !== "reset") throw new AppError(400, "NOT_CONFIRMED", "未确认恢复，账号未修改。");
  const { databasePath } = readConfig();
  // Never create an empty database because of a mistyped DATABASE_PATH.
  if (!existsSync(databasePath)) throw new AppError(404, "DATABASE_MISSING", "找不到数据库文件，请核对 DATABASE_PATH；账号未修改。");
  const context = openDatabase(databasePath);
  try {
    await resetAdminPassword(context, { email, password });
    console.log("管理员密码已恢复；全部旧会话已撤销。请重新登录。");
  } finally {
    context.sqlite.close();
  }
}

main().catch(error => {
  console.error(error instanceof z.ZodError ? "邮箱或密码不符合要求，未修改账号。" : error instanceof AppError ? error.message : "账号操作失败。请确认项目配置、数据库迁移及输入；不会显示数据库查询或凭证。");
  process.exitCode = 1;
});
