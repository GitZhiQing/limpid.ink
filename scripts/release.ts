/**
 * Cut a release: pick the next version from Conventional Commits since the last tag, run the fast
 * local check, bump package.json and the image pinned in deploy/compose.env.example, commit
 * "chore(release): 发布 vX.Y.Z", tag and push. Pushing the tag starts
 * .github/workflows/release.yml, which runs the full test suite in parallel with the multi-arch
 * image builds and publishes the GitHub Release once both pass. See docs/release.md.
 *
 *   npm run release                 next version from the commits (feat → minor, fix → patch, ! → major)
 *   npm run release -- 0.2.0        an explicit version
 *   npm run release -- --dry-run    show what would happen, change nothing
 *   npm run release -- --with-e2e   also run the browser suite locally before tagging
 */
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { "dry-run": { type: "boolean", default: false }, "with-e2e": { type: "boolean", default: false } } });
const dryRun = values["dry-run"];
const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
const fail = (message: string): never => { console.error(`✗ ${message}`); process.exit(1); };
const semver = /^(\d+)\.(\d+)\.(\d+)$/;

// 1. A clean, up-to-date main.
if (git("rev-parse", "--abbrev-ref", "HEAD") !== "main") fail("请在 main 分支上发版。");
if (git("status", "--porcelain")) fail("工作区有未提交的改动。请先提交，或用 git stash -u 临时收起改动。");
git("fetch", "--quiet", "--tags", "origin");
if (git("rev-parse", "HEAD") !== git("rev-parse", "origin/main")) fail("本地 main 与 origin/main 不一致，请先推送或拉取。");

// 2. What changed since the last release.
const lastTag = spawnSync("git", ["describe", "--tags", "--abbrev=0", "--match", "v*"], { encoding: "utf8" }).stdout.trim() || null;
const range = lastTag ? `${lastTag}..HEAD` : "HEAD";
const subjects = git("log", range, "--format=%s%n%b%n---END---").split("---END---\n").map(entry => entry.trim()).filter(Boolean);
if (!subjects.length) fail(`自 ${lastTag} 以来没有新提交，无需发版。`);

const current = JSON.parse(readFileSync("package.json", "utf8")).version as string;
const base = (lastTag?.slice(1) ?? current).match(semver) ?? fail(`无法识别当前版本 ${current}。`);
let next: string;
if (positionals[0]) {
  if (!semver.test(positionals[0])) fail(`版本号 ${positionals[0]} 不是 X.Y.Z 格式。`);
  next = positionals[0];
} else if (!lastTag) {
  next = current; // the first release keeps the version already in package.json
} else {
  const [major, minor, patch] = base.slice(1).map(Number);
  const breaking = subjects.some(entry => /^[a-z]+(\([^)]*\))?!:/.test(entry) || /\nBREAKING CHANGE:/.test(entry));
  const feature = subjects.some(entry => /^feat(\([^)]*\))?:/.test(entry));
  // Before 1.0.0 a breaking change bumps the minor version, as SemVer allows for 0.x.
  next = breaking ? (major === 0 ? `0.${minor + 1}.0` : `${major + 1}.0.0`) : feature ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`;
}
const tag = `v${next}`;
if (git("tag", "--list", tag)) fail(`标签 ${tag} 已存在。`);
// The example deployment config pins the released image; it moves with every release so that a
// checkout of any tag deploys exactly the image built from it.
const exampleConfig = "deploy/compose.env.example";
const pinnedImage = /^LIMPID_IMAGE=ghcr\.io\/gitzhiqing\/limpid\.ink:\d+\.\d+\.\d+$/m;
if (!pinnedImage.test(readFileSync(exampleConfig, "utf8"))) fail(`${exampleConfig} 里找不到固定版本的 LIMPID_IMAGE=ghcr.io/gitzhiqing/limpid.ink:X.Y.Z。`);

const changedMigrations = lastTag
  ? git("diff", "--name-only", "--diff-filter=AM", `${lastTag}..HEAD`, "--", "drizzle").split("\n").filter(file => file.endsWith(".sql"))
  : [];
console.log(`上次发版：${lastTag ?? "（无）"}`);
console.log(`新版本：  ${tag}（${subjects.length} 个提交）`);
console.log(`数据库迁移：${changedMigrations.length ? `需要（${changedMigrations.join("、")}）` : "不需要"}`);
for (const entry of subjects) console.log(`  · ${entry.split("\n")[0]}`);
if (dryRun) { console.log("\n--dry-run：未做任何改动。"); process.exit(0); }

// 3. Local checks first. The release workflow runs the full browser suite and is authoritative.
const run = (script: string) => {
  console.log(`\n→ npm run ${script}`);
  if (spawnSync("npm", ["run", script], { stdio: "inherit", shell: process.platform === "win32" }).status !== 0) fail(`npm run ${script} 未通过，已停止，没有做任何改动。`);
};
run("check"); if (values["with-e2e"]) run("test:e2e");

// 4. Bump, commit, tag, push. The tag push triggers the release workflow.
for (const file of ["package.json", "package-lock.json"]) {
  const data = JSON.parse(readFileSync(file, "utf8"));
  data.version = next;
  if (file === "package-lock.json") data.packages[""].version = next;
  writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
}
writeFileSync(exampleConfig, readFileSync(exampleConfig, "utf8").replace(pinnedImage, `LIMPID_IMAGE=ghcr.io/gitzhiqing/limpid.ink:${next}`));
if (git("status", "--porcelain")) {
  git("add", "package.json", "package-lock.json", exampleConfig);
  git("commit", "--quiet", "-m", `chore(release): 发布 ${tag}`);
}
git("tag", "-a", tag, "-m", `limpid.ink ${tag}`);
git("push", "--quiet", "--atomic", "origin", "main", tag);
console.log(`\n✓ 已推送 ${tag}。GitHub 正在运行发版流程：`);
console.log("  https://github.com/GitZhiQing/limpid.ink/actions/workflows/release.yml");
