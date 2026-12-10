import { defineConfig } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import path from "node:path";

process.env.E2E_ADMIN_EMAIL ??= `owner-${randomUUID()}@example.test`;
process.env.E2E_ADMIN_PASSWORD ??= randomBytes(24).toString("base64url");
process.env.E2E_AUTH_SECRET ??= randomBytes(48).toString("base64url");
process.env.E2E_DATABASE_PATH ??= path.resolve(".test-data", `e2e-${randomUUID()}`, "blog.sqlite");

export default defineConfig({
  testDir: "./tests/e2e",
  workers: 1,
  fullyParallel: false,
  timeout: 60000,
  expect: { timeout: 10000 },
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:3100",
    headless: true,
    channel: process.platform === "win32" ? "msedge" : undefined,
    trace: "off",
    screenshot: "only-on-failure"
  },
  webServer: {
    // Run against the production build: it is the deployed shape and it does not rewrite the
    // dev cache on every request. The build and cache are isolated in .next-e2e.
    command: "node --import tsx tests/e2e/prepare.ts && node node_modules/next/dist/bin/next build --webpack && node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3100",
    url: "http://127.0.0.1:3100/api/auth/get-session",
    reuseExistingServer: false,
    timeout: 600000,
    env: {
      LIMPID_E2E: "1",
      APP_URL: "http://127.0.0.1:3100",
      DATABASE_PATH: process.env.E2E_DATABASE_PATH,
      AUTH_SECRET: process.env.E2E_AUTH_SECRET,
      ADMIN_EMAIL: process.env.E2E_ADMIN_EMAIL,
      ADMIN_PASSWORD: process.env.E2E_ADMIN_PASSWORD,
      BACKUP_ROOT: path.join(path.dirname(process.env.E2E_DATABASE_PATH), "backups"),
      RESTORE_ROOT: path.join(path.dirname(process.env.E2E_DATABASE_PATH), "restore-checks"),
      NEXT_TELEMETRY_DISABLED: "1"
    }
  }
});
