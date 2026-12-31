/**
 * Release notes for a released tag, as Markdown on stdout. No dependencies, so the publish job
 * runs it without `npm ci`; also handy locally:
 *
 *   node scripts/release-notes.mjs v0.16.0
 *
 * Structure is intentionally stable for both people and agents: the upgrade section starts with
 * `数据库迁移：需要/不需要`, user-visible changes are grouped by type, internal commits are folded
 * under 维护, and deployment links point at the tag's docs.
 */
import { execFileSync, spawnSync } from "node:child_process";

const tag = process.argv[2];
if (!tag) { console.error("用法：node scripts/release-notes.mjs vX.Y.Z"); process.exit(1); }
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const previous = spawnSync("git", ["describe", "--tags", "--abbrev=0", "--match", "v*", `${tag}^`], { encoding: "utf8" }).stdout.trim() || null;
const range = previous ? `${previous}..${tag}` : tag;
const repository = "https://github.com/GitZhiQing/limpid.ink";
const version = tag.replace(/^v/, "");

const migrations = previous
  ? git("diff", "--name-only", "--diff-filter=AM", `${previous}..${tag}`, "--", "drizzle").split("\n").filter(file => file.endsWith(".sql"))
  : [];
let needsMigration = migrations.length > 0;

const sections = [["新功能", /^feat$/], ["修复", /^fix$/], ["性能", /^perf$/]];
const maintenanceTypes = /^(refactor|docs|style|test|build|ci|chore|revert)$/;
const groups = new Map();
const maintenance = [];
const breaking = [];
let breaksDatabase = false;
for (const line of git("log", range, "--format=%H%x1f%s%x1f%b%x1e").split("\x1e").map(entry => entry.trim()).filter(Boolean)) {
  const [hash, subject, body] = line.split("\x1f");
  const match = subject.match(/^([a-z]+)(?:\(([^)]+)\))?(!)?:\s*(.+)$/);
  if (!match) continue;
  const [, type, scope, bang, description] = match;
  if (type === "chore" && scope === "release") continue;
  const item = `- ${scope ? `**${scope}**：` : ""}${description} ([${hash.slice(0, 7)}](${repository}/commit/${hash}))`;
  // A breaking change is marked with "!"; its first body paragraph says what to do when upgrading.
  // (The uppercase BREAKING CHANGE footer is still recognised for older commits.)
  const legacyFooter = (body ?? "").match(/BREAKING CHANGE:\s*(.+)/)?.[1];
  if (scope === "db" && (bang || type === "feat" || type === "fix")) { needsMigration = true; breaksDatabase = true; }
  if (bang || legacyFooter) {
    const upgrade = legacyFooter ?? (body ?? "").trim().split(/\n\s*\n/)[0]?.replace(/\s*\n\s*/g, " ");
    breaking.push(item + (upgrade ? `\n  ${upgrade}` : ""));
    continue;
  }
  const section = sections.find(([, pattern]) => pattern.test(type))?.[0];
  if (section) groups.set(section, [...(groups.get(section) ?? []), item]);
  else if (maintenanceTypes.test(type)) maintenance.push(item);
}

const out = [];
out.push("## 升级提示\n");
out.push(`数据库迁移：${needsMigration ? (migrations.length ? `需要（${migrations.map(file => `\`${file}\``).join("、")}）` : "需要") : "不需要"}`);
const hasBaseline = spawnSync("git", ["cat-file", "-e", `${tag}:drizzle/0000_baseline.sql`]).status === 0;
if (needsMigration) {
  if (migrations.includes("drizzle/0000_baseline.sql")) {
    out.push("", "本次为迁移基线收拢：升级时会登记基线并替换旧迁移记录；v0.16.0 旧库同时补齐评论网站列，不改写已有内容。v0.16.0 之前的数据库请先升级到 v0.16.0。");
  } else if (breaksDatabase && hasBaseline) {
    out.push("", "本次修复旧版数据库的升级兼容：从 v0.16.0 升级时仍会补齐评论网站列并登记单一基线，不改写已有内容；v0.16.0 之前的数据库请先升级到 v0.16.0。");
  }
  out.push("", "已有站点请先完成完整备份并停止应用，再显式执行一次迁移：", "");
  out.push("```bash");
  out.push("docker compose --env-file deploy/compose.env -f deploy/compose.yaml stop app");
  out.push("docker compose --env-file deploy/compose.env -f deploy/compose.yaml run --rm app node ops/migrate.mjs");
  out.push("docker compose --env-file deploy/compose.env -f deploy/compose.yaml up -d");
  out.push("```");
}
if (breaking.length) out.push("", "### 不兼容改动\n", ...breaking, "");

for (const [name] of sections) {
  const items = groups.get(name);
  if (items?.length) out.push("", `## ${name}\n`, ...items);
}
if (maintenance.length) {
  out.push("", "## 维护\n", "<details>", "<summary>展开内部改动（重构、文档、测试、构建等）</summary>", "", ...maintenance, "", "</details>");
}

const deployment = `${repository}/blob/${tag}/docs/deployment.md`;
out.push("", "## 部署\n");
out.push(`镜像：\`ghcr.io/gitzhiqing/limpid.ink:${version}\`（linux/amd64、linux/arm64）`, "");
out.push("```bash", `docker pull ghcr.io/gitzhiqing/limpid.ink:${version}`, "```", "");
out.push(`新站按[首次启动](${deployment}#4-首次启动)配置；已有站点先做完整备份，再按[升级与迁移](${deployment}#6-升级与迁移)更新，保留旧镜像和配套数据以便回滚。`);
if (previous) out.push("", `**完整变更**：[${previous}...${tag}](${repository}/compare/${previous}...${tag})`);
console.log(out.join("\n").trimEnd());
