import { build } from "esbuild";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
const root = path.resolve("ops"); if (!existsSync(root)) mkdirSync(root);
await build({ entryPoints: { entry: "scripts/container-entry.ts", health: "scripts/container-health.ts", migrate: "scripts/migrate.ts", admin: "scripts/admin.ts", backup: "scripts/backup.ts" }, outdir: root, outExtension: { ".js": ".mjs" }, bundle: true, platform: "node", target: "node22", format: "esm", packages: "external", sourcemap: false, logLevel: "info" });
