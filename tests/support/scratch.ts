import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/* Where tests put the files they make: databases, uploads, backups, screenshots.

   Everything lives under one directory per run in the system temp folder, never inside the project:
   - nothing piles up in the working tree, and `git status` stays clean;
   - the OS and its cleanup tools treat it as disposable;
   - a test that goes wrong cannot touch data/ (the real and the development databases).

   The run directory is chosen once (by Vitest's or Playwright's global setup) and passed to every
   worker in LIMPID_TEST_RUN. Run directories older than a day are removed when the next run starts,
   so the last few runs stay around to look at after a failure. */

export const TEST_ROOT = path.join(os.tmpdir(), "limpid-ink-tests");
const KEEP_MS = 24 * 60 * 60 * 1000;

/** Start a run: make its directory, clear runs older than a day, and export it to workers. */
export function startRun(label: string) {
  mkdirSync(TEST_ROOT, { recursive: true });
  for (const name of readdirSync(TEST_ROOT)) {
    const full = path.join(TEST_ROOT, name);
    try { if (Date.now() - statSync(full).mtimeMs > KEEP_MS) rmSync(full, { recursive: true, force: true }); }
    catch { /* another run may be cleaning up at the same time */ }
  }
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+$/, "").replace("T", "-");
  const run = mkdtempSync(path.join(TEST_ROOT, `${stamp}-${label}-`));
  process.env.LIMPID_TEST_RUN = run;
  return run;
}

/** This run's directory. Outside a test run (a script started by hand) a fresh one is made. */
export function runDirectory() {
  return process.env.LIMPID_TEST_RUN ?? startRun("manual");
}

/** A new empty directory for one test file or case, named after it for easier reading. */
export function scratch(name: string) {
  const parent = runDirectory();
  mkdirSync(parent, { recursive: true });
  return mkdtempSync(path.join(parent, `${name}-`));
}

/** A path for an artifact worth looking at after the run (a screenshot, a report). */
export function artifact(name: string) {
  const directory = path.join(runDirectory(), "artifacts");
  mkdirSync(directory, { recursive: true });
  return path.join(directory, name);
}
