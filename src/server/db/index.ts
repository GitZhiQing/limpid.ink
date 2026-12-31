import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { readConfig } from "../config";
import * as schema from "./schema";

// Migration hashes from the chain squashed into 0000_baseline. The first 15 entries are exactly
// what v0.16.0 shipped; the last (0015_comment-website) was added on the way to v0.17.0.
export const LEGACY_MIGRATIONS = [
  "374bdb342bc162ec8b90b4cdad4be97a6ab3b0200b1fdde9a3bc70669c4508a4",
  "37d9f4199946abfb78ba89a34c44fc40962e0938f41df81fd69a4e88c5e3225b",
  "e49b6fbfa888f24fb134040f72e24ed191cfac62a2b23a7c8b2fb4f4b22b912f",
  "29588b2efef8cbd71468da8a53f4799eeccfcb2818e666561f93e11cdb1ed90c",
  "f7d11cdd956503582d2021a75eb0e5a3cf08ac622801704cf7c53ddbd08460a8",
  "64a91f50d0dd4189123a0f1df806faba3c14f624a0769dd3f36cb4c243cdea93",
  "7a132ae615f527ad940c26c99648f5dc9db507e3ef314232b571239a7ec64f28",
  "0c039b25cccbf376e43bdf5d05f60aa2c1737bcf2b05335188e77469bae3ff13",
  "9141fc4dabc5df436d717b3f903326d39a504cad8de69596c194d0376002c8b3",
  "8c5b8ca310c40bcc965f5d9a0e54b1edfbdb7d949ea923bcd30c69cbd9886346",
  "6845b17659c73499b323aa27c728010f98302700ae722a184f49471061c88031",
  "79a3f8293bbd568ce678d1612695b793fecfbd9fb87a30700f5ac37fd305b0e3",
  "a221d810df83b31dc81f9e002eb0d0c1156c894e5482c176139412b803d259b9",
  "e0d3d48ea77422c7f2d8f3768ff519badfbc18864b3707fdd79ec9205c396926",
  "7fe1a10db83e2195cbb58d76fe5935e6b705c439a1682bc24a68b0ba6c028e53",
  "fec2616ce128d0a3acc469465b8a28f572dd5b2c564d01a370115e6e6096aace"
] as const;
// v0.16.0 shipped 15 migrations; those databases also lack the comments.website column.
export const LEGACY_V016_COUNT = 15;

type MigrationJournal = { entries: { tag: string; when: number }[] };
export type MigrationState =
  | { kind: "fresh" | "current" | "pending" | "legacy" | "legacy-partial" | "newer" | "unknown"; applied: number; total: number };

function readMigrationJournal(folder: string) {
  const journal = JSON.parse(readFileSync(path.join(folder, "meta", "_journal.json"), "utf8")) as MigrationJournal;
  const hashes = journal.entries.map(entry => createHash("sha256").update(readFileSync(path.join(folder, `${entry.tag}.sql`), "utf8")).digest("hex"));
  return { entries: journal.entries, hashes };
}

/** Compares the applied migration hashes with the journal and the released legacy chain. */
export function inspectMigrations(context: DatabaseContext, folder = path.resolve("drizzle")): MigrationState {
  if (!existsSync(path.join(folder, "meta", "_journal.json"))) throw new Error("迁移目录不存在，不能检查数据库。");
  const { entries, hashes } = readMigrationJournal(folder);
  const total = entries.length;
  const table = context.sqlite.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = '__drizzle_migrations'").get();
  const rows = table ? context.sqlite.prepare("SELECT hash FROM __drizzle_migrations ORDER BY created_at ASC").all() as { hash: string }[] : [];
  const applied = rows.length;
  const appliedHashes = rows.map(row => row.hash);
  const matchesPrefix = (expected: readonly string[]) => applied <= expected.length && appliedHashes.every((hash, index) => hash === expected[index]);
  if (applied === 0) return { kind: "fresh", applied, total };
  if (matchesPrefix(LEGACY_MIGRATIONS)) return { kind: applied >= LEGACY_V016_COUNT ? "legacy" : "legacy-partial", applied, total };
  if (applied <= total && matchesPrefix(hashes)) return { kind: applied === total ? "current" : "pending", applied, total };
  if (applied > total) return { kind: "newer", applied, total };
  return { kind: "unknown", applied, total };
}

function adoptLegacyBaseline(context: DatabaseContext, folder: string) {
  const journal = JSON.parse(readFileSync(path.join(folder, "meta", "_journal.json"), "utf8")) as MigrationJournal;
  const baseline = journal.entries[0];
  if (!baseline) throw new Error("迁移目录为空，不能登记基线。");
  const hash = createHash("sha256").update(readFileSync(path.join(folder, `${baseline.tag}.sql`), "utf8")).digest("hex");
  context.sqlite.transaction(() => {
    // A v0.16.0 database lacks the column 0015_comment-website added during the v0.17.0 cycle; the
    // baseline already includes it. A database that ran that migration already has the column.
    const columns = context.sqlite.pragma("table_info(comments)") as { name: string }[];
    if (!columns.some(column => column.name === "website")) context.sqlite.exec("ALTER TABLE `comments` ADD `website` text");
    context.sqlite.prepare("DELETE FROM __drizzle_migrations").run();
    context.sqlite.prepare("INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)").run(hash, baseline.when);
  }).immediate();
}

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
  const state = inspectMigrations(context, folder);
  if (state.kind === "newer") throw new Error("数据库比当前镜像更新；请使用配套镜像或先隔离恢复，不执行降级迁移。");
  if (state.kind === "legacy-partial") throw new Error("数据库来自 v0.16.0 之前的版本；请先升级到 v0.16.0，再升级当前版本。");
  if (state.kind === "unknown") throw new Error("数据库迁移记录与当前镜像不一致，不能安全迁移；请核对版本并先完成备份。");
  if (state.kind === "fresh" && context.sqlite.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> '__drizzle_migrations'").all().length) {
    throw new Error("已有未知表的数据库没有迁移记录，不初始化或覆盖。");
  }
  const adoptedLegacy = state.kind === "legacy";
  if (adoptedLegacy) adoptLegacyBaseline(context, folder);
  migrate(context.db, { migrationsFolder: folder });
  const integrity = context.sqlite.pragma("quick_check", { simple: true });
  if (integrity !== "ok") throw new Error("SQLite 完整性检查失败。");
  return { adoptedLegacy };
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
