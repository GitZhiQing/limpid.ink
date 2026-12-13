import { defineConfig } from "vitest/config";
import path from "node:path";

// Same rule as tests/support/agent.ts (inlined: the config is loaded before TypeScript paths resolve).
const quiet = process.env.LIMPID_TEST_QUIET === "1" || (process.env.LIMPID_TEST_QUIET !== "0" && ["AI_AGENT", "CLAUDECODE", "CLAUDE_CODE", "CODEX_SANDBOX", "CODEX_THREAD_ID", "CURSOR_AGENT", "GEMINI_CLI", "COPILOT_AGENT", "AUGMENT_AGENT", "OPENCODE", "CODEBUDDY_TOOL_CALL_ID"].some(name => !!process.env[name]));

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
    ...(quiet && { reporters: ["minimal"], silent: "passed-only" as const })
  }
});
