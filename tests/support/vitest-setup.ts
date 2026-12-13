import { startRun } from "./scratch";

// Runs once before any test file: every file shares this run's scratch directory (see scratch.ts).
export default function setup() {
  const run = startRun("unit");
  if (process.env.LIMPID_TEST_VERBOSE === "1") console.log(`测试临时文件：${run}`);
}
