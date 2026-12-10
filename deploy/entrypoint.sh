#!/bin/sh
set -eu
umask 077
# flock is supplied by Debian util-linux. A crash releases the kernel lock; the small
# lock file stays on the data volume. Never delete datasets to reclaim a stale lock.
# Commands that must not run beside the app (ops/migrate.mjs) take this lock themselves,
# so they behave the same under `docker compose run` and `docker compose exec`.
lock="${LIMPID_LOCK_FILE:-/app/data/.app.lock}"
if [ "$#" -gt 0 ]; then exec "$@"; fi
# Probe first only to explain a refusal; the exec'd flock below is what holds the lock.
status=0
flock -n -E 75 "$lock" true || status=$?
if [ "$status" -eq 75 ]; then
  echo "另一个应用实例正在使用数据目录（$lock），本实例不启动。" >&2
  echo "运维命令请用 docker compose exec 在运行中的容器里执行；需要停机的命令（如迁移）先 docker compose stop app。" >&2
  exit 75
elif [ "$status" -ne 0 ]; then
  echo "无法打开数据目录锁 $lock：请确认数据卷已挂载，且目录属于 uid 1000、权限 700。" >&2
  exit "$status"
fi
exec flock -n -E 75 "$lock" node ops/entry.mjs
