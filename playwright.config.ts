import { defineConfig } from "@playwright/test";
import path from "node:path";
import { quietOutput } from "./tests/support/agent";
import { TEST_ROOT } from "./tests/support/scratch";

/* Browser tests run against a production build of the current sources, served on a free port from a
   fresh database in the system temp folder (tests/e2e/global-setup.ts). The build is reused while the
   sources are unchanged, so a run after editing only tests starts in seconds.

   One worker: the tests share one server and one owner account, and several of them measure layout.
   The global setup exports the server's address (PLAYWRIGHT_TEST_BASE_URL, which `baseURL` reads) and
   the owner's credentials; tests get them through ./tests/e2e/support.ts. */
export default defineConfig({
  testDir: "./tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  workers: 1,
  fullyParallel: false,
  timeout: 60000,
  expect: { timeout: 10000 },
  // Failure screenshots and traces stay out of the project, next to the other test files.
  outputDir: path.join(TEST_ROOT, "playwright-results"),
  // A coding agent reads the output in full: print only failures and the summary there.
  reporter: process.env.CI ? [["list"], ["github"]] : [[quietOutput() ? "failures" : "list"]],
  use: {
    headless: true,
    channel: process.platform === "win32" ? "msedge" : undefined,
    trace: "retain-on-failure",
    screenshot: "only-on-failure"
  }
});
