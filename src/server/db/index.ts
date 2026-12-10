import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { readConfig } from "../config";
import * as schema from "./schema";

export function openDatabase(filename: string) {
  const absolute = path.resolve(filename);
  const parent = path.dirname(absolute);
  if (!existsSync(parent)) mkdirSync(parent, { recursive: true });
  const sqlite = new Database(absolute);
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("busy_timeout = 5000");
  sqlite.pragma("synchronous = FULL");
  const db = drizzle(sqlite, { schema });
  return { sqlite, db, filename: absolute };
}

export type DatabaseContext = ReturnType<typeof openDatabase>;

// Verification must never create a missing database or change its journal mode.
export function openReadonlyDatabase(filename: string): DatabaseContext {
  const absolute = path.resolve(filename);
  const sqlite = new Database(absolute, { readonly: true, fileMustExist: true });
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");
  sqlite.pragma("query_only = ON");
  return { sqlite, db: drizzle(sqlite, { schema }), filename: absolute };
}

export function applyMigrations(context: DatabaseContext, folder = path.resolve("drizzle")) {
  if (!existsSync(folder)) throw new Error("迁移目录不存在，不能初始化数据库。");
  migrate(context.db, { migrationsFolder: folder });
  const integrity = context.sqlite.pragma("quick_check", { simple: true });
  if (integrity !== "ok") throw new Error("SQLite 完整性检查失败。");
}

const globalDatabase = globalThis as typeof globalThis & { limpidDatabase?: DatabaseContext };
export function getDatabase() {
  const filename = readConfig().databasePath;
  if (globalDatabase.limpidDatabase && globalDatabase.limpidDatabase.filename !== filename) {
    throw new Error("运行中的数据库路径不允许变更，请重启应用。");
  }
  globalDatabase.limpidDatabase ??= openDatabase(filename);
  return globalDatabase.limpidDatabase;
}
