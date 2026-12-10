import { openDatabase, applyMigrations } from "../../src/server/db";
import { readConfig } from "../../src/server/config";
import { initializeAdmin } from "../../src/server/admin-account";
import { parkBuild } from "../../scripts/build-cache";

// Only the previous test build is moved aside (one copy kept), never the running application's .next.
// The test database lives in its own directory under .test-data; development data is untouched.
parkBuild(".next-e2e", "next-cache");

if (!process.env.ADMIN_EMAIL || !process.env.ADMIN_PASSWORD) throw new Error("测试凭证缺失。");
const context = openDatabase(readConfig().databasePath);
try {
  applyMigrations(context);
  await initializeAdmin(context, { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD });
  console.log("已初始化隔离的真实 SQLite 测试数据库。生产数据不受影响。");
} finally { context.sqlite.close(); }
