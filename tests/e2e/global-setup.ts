import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, openSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { ensureBuild } from "../../scripts/build-cache";
import { applyMigrations, openDatabase } from "../../src/server/db";
import { initializeAdmin } from "../../src/server/admin-account";
import { startRun } from "../support/scratch";

/* Once per browser-test run:
   1. a production build of the current sources (reused when nothing changed, see build-cache.ts);
   2. a fresh run directory in the system temp folder, with an empty database and the owner account;
   3. `next start` on a free port, its log written to the run directory;
   and the returned function stops the server afterwards. Tests read where things are from the
   environment exported here (tests/e2e/support.ts). */

function freePort() {
  return new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => typeof address === "object" && address ? resolve(address.port) : reject(new Error("没有拿到可用端口。")));
    });
  });
}
async function waitUntilUp(url: string, child: ChildProcess, log: string) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`测试服务启动失败（退出码 ${child.exitCode}），日志：${log}`);
    try { if ((await fetch(url)).ok) return; } catch { /* not listening yet */ }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error(`测试服务 60 秒内没有就绪，日志：${log}`);
}

export default async function globalSetup() {
  const log = (line: string) => console.log(`[e2e] ${line}`);
  const directory = await ensureBuild("e2e", {}, log);
  const run = startRun("e2e");
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  // The database, its uploads/, and backups/ and restore-checks/ all sit directly in the run directory.
  const databasePath = path.join(run, "blog.sqlite");
  const secrets = { E2E_ADMIN_EMAIL: `owner-${randomBytes(4).toString("hex")}@example.test`, E2E_ADMIN_PASSWORD: randomBytes(24).toString("base64url"), E2E_AUTH_SECRET: randomBytes(48).toString("base64url") };

  mkdirSync(path.dirname(databasePath), { recursive: true });
  const database = openDatabase(databasePath);
  try { applyMigrations(database); await initializeAdmin(database, { email: secrets.E2E_ADMIN_EMAIL, password: secrets.E2E_ADMIN_PASSWORD }); }
  finally { database.sqlite.close(); }

  const serverLog = path.join(run, "server.log");
  const output = openSync(serverLog, "a");
  const server = spawn(process.execPath, [path.resolve("node_modules/next/dist/bin/next"), "start", "--hostname", "127.0.0.1", "--port", String(port)], {
    cwd: process.cwd(),
    env: {
      ...process.env, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1", LIMPID_DIST_DIR: directory,
      APP_URL: origin, DATABASE_PATH: databasePath, AUTH_SECRET: secrets.E2E_AUTH_SECRET,
      BACKUP_ROOT: path.join(run, "backups"), RESTORE_ROOT: path.join(run, "restore-checks"), LIMPID_AUTO_IP_DATABASE: "0"
    },
    stdio: ["ignore", output, output]
  });
  await waitUntilUp(`${origin}/api/auth/get-session`, server, serverLog);
  // PLAYWRIGHT_TEST_BASE_URL is what Playwright's own `baseURL` fixture reads when the config sets none.
  Object.assign(process.env, secrets, { E2E_ORIGIN: origin, E2E_DATABASE_PATH: databasePath, PLAYWRIGHT_TEST_BASE_URL: origin });
  log(`服务 ${origin}，临时文件 ${run}`);

  return async () => {
    if (server.exitCode !== null) return;
    server.kill();
    await new Promise(resolve => { server.once("exit", resolve); setTimeout(resolve, 5000); });
  };
}
