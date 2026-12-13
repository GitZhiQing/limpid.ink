/** Whether test output should list only failures: under a coding agent (which reads every line) or when
 *  asked with LIMPID_TEST_QUIET=1. LIMPID_TEST_QUIET=0 always prints every test.
 *  vitest.config.ts repeats this list; keep the two in step. */
export function quietOutput(environment: NodeJS.ProcessEnv = process.env) {
  if (environment.LIMPID_TEST_QUIET === "1") return true;
  if (environment.LIMPID_TEST_QUIET === "0") return false;
  return ["AI_AGENT", "CLAUDECODE", "CLAUDE_CODE", "CODEX_SANDBOX", "CODEX_THREAD_ID", "CURSOR_AGENT", "GEMINI_CLI", "COPILOT_AGENT", "AUGMENT_AGENT", "OPENCODE", "CODEBUDDY_TOOL_CALL_ID"]
    .some(name => !!environment[name]);
}
