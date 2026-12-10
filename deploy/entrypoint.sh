#!/bin/sh
set -eu
umask 077
# flock is supplied by Debian util-linux. A crash releases the kernel lock; the small
# lock file stays on the data volume. Never delete datasets to reclaim a stale lock.
if [ "$#" -gt 0 ]; then
  case "$*" in
    *ops/migrate.mjs*|*ops/admin.mjs*) exec flock -n -E 75 /app/data/.app.lock "$@" ;;
    *) exec "$@" ;;
  esac
fi
exec flock -n -E 75 /app/data/.app.lock node ops/entry.mjs
