/**
 * Release notes from Conventional Commits between two tags, grouped by type, as Markdown on stdout.
 * Used by .github/workflows/release.yml; also handy locally:
 *
 *   npx tsx scripts/release-notes.ts v0.2.0          notes for v0.2.0 (since the previous tag)
 */
import { execFileSync, spawnSync } from "node:child_process";

const tag = process.argv[2];
if (!tag) { console.error("用法：tsx scripts/release-notes.ts vX.Y.Z"); process.exit(1); }
const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
const previous = spawnSync("git", ["describe", "--tags", "--abbrev=0", "--match", "v*", `${tag}^`], { encoding: "utf8" }).stdout.trim() || null;
const range = previous ? `${previous}..${tag}` : tag;
const repository = "https://github.com/GitZhiQing/limpid.ink";

const sections: [string, RegExp][] = [
  ["新功能", /^feat$/], ["修复", /^fix$/], ["性能", /^perf$/], ["重构", /^refactor$/], ["文档", /^docs$/],
  ["构建与依赖", /^build$/], ["持续集成", /^ci$/], ["测试", /^test$/]
];
const groups = new Map<string, string[]>(); const breaking: string[] = [];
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
  if (bang || legacyFooter) {
    const upgrade = legacyFooter ?? (body ?? "").trim().split(/\n\s*\n/)[0]?.replace(/\s*\n\s*/g, " ");
    breaking.push(item + (upgrade ? `\n  ${upgrade}` : ""));
  }
  const section = sections.find(([, pattern]) => pattern.test(type))?.[0] ?? "其他";
  groups.set(section, [...(groups.get(section) ?? []), item]);
}

const out: string[] = [];
if (breaking.length) out.push("## ⚠️ 不兼容的改动\n", ...breaking, "");
for (const [name] of [...sections, ["其他", /./] as [string, RegExp]]) {
  const items = groups.get(name);
  if (items?.length) out.push(`## ${name}\n`, ...items, "");
}
out.push("## 部署\n");
out.push("```bash", `docker pull ghcr.io/gitzhiqing/limpid.ink:${tag.slice(1)}`, "```", "");
out.push(`镜像支持 linux/amd64 与 linux/arm64，推荐直接使用，服务器上无需构建。新部署检出 \`${tag}\` 后按 README 操作，\`deploy/compose.env.example\` 已指向这个镜像。升级已有部署时先备份，把 \`deploy/compose.env\` 里的 \`LIMPID_IMAGE\` 改为 \`ghcr.io/gitzhiqing/limpid.ink:${tag.slice(1)}\`，再执行 \`pull\` 和 \`up -d\`；旧镜像留着以便回滚。`);
if (previous) out.push("", `**完整变更**：[${previous}...${tag}](${repository}/compare/${previous}...${tag})`);
console.log(out.join("\n"));
