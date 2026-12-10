// Checks a commit message against the repository convention (see AGENTS.md):
// Conventional Commits, all lowercase, description written in Simplified Chinese.
//
//   node scripts/commit-msg.mjs <file>        used by the .githooks/commit-msg hook
//   node scripts/commit-msg.mjs --text "msg"  check a message directly
import { readFileSync } from "node:fs";

const types = ["feat", "fix", "docs", "style", "refactor", "perf", "test", "build", "ci", "chore", "revert"];
const message = process.argv[2] === "--text" ? process.argv[3] ?? "" : readFileSync(process.argv[2], "utf8");
// Lines git strips (comments, the scissors section of `commit -v`) are not part of the message.
const lines = message.split("\n");
const scissors = lines.findIndex(line => /^# -+ >8 -+$/.test(line));
const text = (scissors >= 0 ? lines.slice(0, scissors) : lines).filter(line => !line.startsWith("#")).join("\n").trim();
const subject = text.split("\n")[0] ?? "";
const problems = [];

// Commits git writes itself (merges, reverts, fixups) are left alone.
if (/^(Merge|Revert ")|^(fixup|squash|amend)! /.test(subject)) process.exit(0);

const match = subject.match(/^([a-z]+)(\([a-z0-9-]+\))?(!)?: (.+)$/);
if (!match) problems.push("标题格式应为 <type>(<scope>): <描述>，例如 fix(editor): 修复自动保存后光标跳动");
else {
  const [, type, , , description] = match;
  if (!types.includes(type)) problems.push(`type「${type}」不在允许范围内：${types.join("、")}`);
  if (!/[\u4e00-\u9fff]/.test(description)) problems.push("描述要用简体中文");
  if (/[。.]$/.test(description)) problems.push("描述结尾不加句号");
  if ([...description].length > 50) problems.push(`描述不超过 50 个字（现在 ${[...description].length} 个）`);
}
const upper = [...new Set(text.match(/[A-Z]/g) ?? [])];
if (upper.length) problems.push(`提交信息要全部小写，发现大写字母：${upper.join(" ")}`);
if (text.split("\n")[1]?.trim()) problems.push("标题和正文之间要空一行");

if (problems.length) {
  console.error("✗ 提交信息不符合约定（见 AGENTS.md）：");
  for (const problem of problems) console.error(`  · ${problem}`);
  console.error(`\n  ${subject}`);
  process.exit(1);
}
