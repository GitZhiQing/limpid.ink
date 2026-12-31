import { spawnSync } from "node:child_process";

/**
 * In the container the app holds an exclusive flock on LIMPID_LOCK_FILE for its whole life
 * (deploy/entrypoint.sh). A command that must not run beside it re-runs itself under the same
 * lock, so `docker compose run` and `docker compose exec` behave alike, and a held lock is
 * explained instead of ending with a silent exit code. Outside the container there is no lock
 * file configured and the command runs directly, as before.
 */
export function runExclusively(usage: string) {
  const lock = process.env.LIMPID_LOCK_FILE;
  if (!lock || process.env.LIMPID_LOCK_HELD === lock) return;
  const result = spawnSync("flock", ["-n", "-E", "75", lock, process.execPath, ...process.execArgv, ...process.argv.slice(1)], { stdio: "inherit", env: { ...process.env, LIMPID_LOCK_HELD: lock } });
  if (result.error) { console.error(`无法获取数据目录锁 ${lock}（需要 util-linux 的 flock）。未做任何修改。`); process.exit(1); }
  if (result.status === 75) {
    console.error(`应用正在运行并持有数据目录锁（${lock}），这个命令需要先停止应用，未做任何修改：\n  docker compose --env-file deploy/compose.env -f deploy/compose.yaml stop app\n  ${usage}\n  docker compose --env-file deploy/compose.env -f deploy/compose.yaml up -d`);
    process.exit(75);
  }
  process.exit(result.status ?? 1);
}
