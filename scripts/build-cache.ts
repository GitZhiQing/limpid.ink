import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

/* Production builds for tests and local previews, kept by what they were built from.

   Each build goes to node_modules/.cache/limpid-ink/builds/<kind>-<fingerprint>/, where the
   fingerprint covers every input that changes the build (sources, public files, configuration, lock
   file). While nothing changed the build is reused: a test run after editing only tests starts in
   seconds instead of minutes.

   node_modules/.cache is where build tools keep regenerable caches: git, Docker and tsc already skip
   it, and `npm ci` clears it. A new build never touches an older one, so a preview still serving the
   previous build keeps working; builds older than the previous one are removed. */

const ROOT = process.cwd();
export const BUILD_ROOT = path.join(ROOT, "node_modules", ".cache", "limpid-ink", "builds");
/** Inputs that change what `next build` produces. Tests, docs and most scripts do not. */
const INPUTS = ["src", "public", "drizzle", "next.config.ts", "postcss.config.mjs", "tsconfig.json", "package-lock.json"];
const IGNORED = new Set(["node_modules", ".DS_Store", "Thumbs.db"]);
const COMPLETE = "limpid-build-complete";
const FINGERPRINT = /^[0-9a-f]{12}$/;

function* files(entry: string): Generator<string> {
  const full = path.join(ROOT, entry);
  if (!existsSync(full)) return;
  if (!statSync(full).isDirectory()) { yield entry; return; }
  for (const item of readdirSync(full, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (IGNORED.has(item.name)) continue;
    const relative = path.join(entry, item.name);
    if (item.isDirectory()) yield* files(relative); else if (item.isFile()) yield relative;
  }
}

/** A short hash of every build input's path and content, plus the build environment. */
export function buildFingerprint(environment: Record<string, string> = {}) {
  const hash = createHash("sha256");
  hash.update(JSON.stringify(Object.entries(environment).sort()));
  for (const entry of INPUTS) for (const file of files(entry)) {
    hash.update(file.split(path.sep).join("/")); hash.update("\0");
    hash.update(readFileSync(path.join(ROOT, file))); hash.update("\0");
  }
  return hash.digest("hex").slice(0, 12);
}

/** Where a build of `kind` with this fingerprint lives, relative to the project (Next.js wants that). */
export function buildDirectory(kind: string, fingerprint: string) {
  return path.relative(ROOT, path.join(BUILD_ROOT, `${kind}-${fingerprint}`)).split(path.sep).join("/");
}
function isBuilt(directory: string) {
  return existsSync(path.join(ROOT, directory, "BUILD_ID")) && existsSync(path.join(ROOT, directory, COMPLETE));
}
/** Complete builds of `kind`, newest first. */
function builds(kind: string) {
  if (!existsSync(BUILD_ROOT)) return [];
  return readdirSync(BUILD_ROOT)
    .filter(name => name.startsWith(`${kind}-`) && FINGERPRINT.test(name.slice(kind.length + 1)))
    .map(name => buildDirectory(kind, name.slice(kind.length + 1)))
    .filter(isBuilt)
    .sort((a, b) => statSync(path.join(ROOT, b, COMPLETE)).mtimeMs - statSync(path.join(ROOT, a, COMPLETE)).mtimeMs);
}
/** The newest complete build of `kind`, whatever its fingerprint; null when there is none. */
export function latestBuild(kind: string) { return builds(kind)[0] ?? null; }

/** Keep the newest two builds of `kind` (the current one and the one a preview may still be serving)
 *  and remove the rest, including builds that never finished. A build still in use is left for later. */
function pruneBuilds(kind: string) {
  if (!existsSync(BUILD_ROOT)) return;
  const keep = new Set(builds(kind).slice(0, 2).map(directory => path.basename(directory)));
  for (const name of readdirSync(BUILD_ROOT)) {
    if (!name.startsWith(`${kind}-`) || keep.has(name)) continue;
    try { rmSync(path.join(BUILD_ROOT, name), { recursive: true, force: true }); }
    catch { /* Windows keeps files of a running server open; try again next time */ }
  }
}

/** A production build of `kind` for the current sources, building it when needed. `environment` is
 *  passed to `next build` and is part of the fingerprint. Returns the build's directory. */
export async function ensureBuild(kind: string, environment: Record<string, string> = {}, log: (line: string) => void = console.log) {
  const fingerprint = buildFingerprint(environment);
  const directory = buildDirectory(kind, fingerprint);
  if (isBuilt(directory)) { log(`复用 ${kind} 构建 ${fingerprint}：源文件没有变化。`); pruneBuilds(kind); return directory; }
  log(`源文件有变化，生成 ${kind} 构建 ${fingerprint}，需要一到几分钟…`);
  const started = Date.now();
  mkdirSync(BUILD_ROOT, { recursive: true });
  // `next build` may add its type paths to the tsconfig it uses. Give it one that only extends the
  // project's, so tsconfig.json is never rewritten. It sits beside the builds, not inside one: `next
  // build` empties its own directory first. next-env.d.ts (not committed) is put back as it was, so
  // the development server's route types keep pointing at its own build.
  const tsconfig = path.relative(ROOT, path.join(BUILD_ROOT, "tsconfig.json")).split(path.sep).join("/");
  const up = path.relative(BUILD_ROOT, ROOT).split(path.sep).join("/");
  writeFileSync(path.join(ROOT, tsconfig), JSON.stringify({ extends: `${up}/tsconfig.json`, include: [`${up}/**/*.ts`, `${up}/**/*.tsx`], exclude: [`${up}/node_modules`, `${up}/docs`, `${up}/.next*`] }, null, 2));
  const envTypes = path.join(ROOT, "next-env.d.ts");
  const previousEnvTypes = existsSync(envTypes) ? readFileSync(envTypes) : null;
  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(ROOT, "node_modules/next/dist/bin/next"), "build", "--webpack"], {
      cwd: ROOT,
      env: { ...process.env, ...environment, LIMPID_DIST_DIR: directory, LIMPID_TSCONFIG: tsconfig, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1" },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let output = "";
    const keep = (chunk: Buffer) => { output = (output + chunk.toString()).slice(-20000); };
    child.stdout.on("data", keep); child.stderr.on("data", keep);
    child.once("error", reject);
    child.once("exit", code => code === 0 ? resolve() : reject(new Error(`next build 失败（退出码 ${code}）。最后的输出：\n${output}`)));
  }).finally(() => { if (previousEnvTypes) writeFileSync(envTypes, previousEnvTypes); });
  writeFileSync(path.join(ROOT, directory, COMPLETE), new Date().toISOString());
  log(`构建完成，用时 ${Math.round((Date.now() - started) / 1000)} 秒。`);
  pruneBuilds(kind);
  return directory;
}
