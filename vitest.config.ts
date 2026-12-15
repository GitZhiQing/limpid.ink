import { defineConfig } from "vitest/config";
import path from "node:path";
import { quietOutput } from "./tests/support/agent.ts";

export default defineConfig({
  resolve: { alias: { "@": path.resolve("src") } },
  test: {
    environment: "node",
    globals: true,
    include: ["tests/**/*.test.ts"],
    testTimeout: 20000,
    hookTimeout: 20000,
    // Each file has its own SQLite database under the run's scratch directory (tests/support/scratch.ts),
    // so files run in parallel; tests inside a file still run in order.
    globalSetup: ["tests/support/vitest-setup.ts"],
    // Under a coding agent: only failures, their logs and the summary.
    ...(quietOutput() && { reporters: ["minimal"], silent: "passed-only" as const })
  }
});
