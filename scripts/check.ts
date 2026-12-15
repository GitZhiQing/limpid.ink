import { spawn } from "node:child_process";
import path from "node:path";

/* npm run check: the fast gate before every commit (about a minute).
   Type check and unit tests run at the same time; their output is printed in that order once both
   have finished, then one line says what passed. Browser tests are separate (npm run test:e2e): they
   need a production build and take longer, so run them after changes to pages, interactions, APIs or the database.

   npm run check -- tests/slug.test.ts   only those test files (the type check always covers everything) */

type Step = { name: string; command: string[] };
const files = process.argv.slice(2);
const steps: Step[] = [
  { name: "类型检查", command: [path.resolve("node_modules/typescript/bin/tsc"), "--noEmit"] },
  { name: files.length ? `单元测试（${files.join(" ")}）` : "单元测试", command: [path.resolve("node_modules/vitest/vitest.mjs"), "run", ...files] }
];

function run(step: Step) {
  return new Promise<{ step: Step; ok: boolean; output: string; seconds: number }>(resolve => {
    const started = Date.now();
    const child = spawn(process.execPath, step.command, { env: { ...process.env, FORCE_COLOR: process.stdout.isTTY ? "1" : "0" }, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", chunk => { output += chunk; });
    child.stderr.on("data", chunk => { output += chunk; });
    child.once("error", error => resolve({ step, ok: false, output: String(error), seconds: 0 }));
    child.once("exit", code => resolve({ step, ok: code === 0, output, seconds: Math.round((Date.now() - started) / 1000) }));
  });
}

const results = await Promise.all(steps.map(run));
for (const result of results) {
  const text = result.output.trim();
  console.log(`── ${result.step.name}：${result.ok ? "通过" : "未通过"}（${result.seconds} 秒）`);
  if (text) console.log(text);
  console.log();
}
const failed = results.filter(result => !result.ok).map(result => result.step.name);
console.log(failed.length ? `✗ 未通过：${failed.join("、")}` : "✓ 类型检查和单元测试都通过。改了页面、交互、接口或数据库时，再跑 npm run test:e2e。");
process.exit(failed.length ? 1 : 0);
