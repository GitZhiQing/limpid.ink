import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import path from "node:path";

/**
 * Move a previous Next.js build out of the way before rebuilding, keeping exactly one older copy.
 * A build directory that is still in use (a running preview on Windows) cannot be renamed; the rename
 * then fails loudly instead of the build silently mixing old and new files. Only generated build
 * folders under .test-data/ are ever removed, never data, uploads or backups.
 */
export function parkBuild(directory: string, label: string) {
  const source = path.resolve(directory);
  if (!existsSync(source)) return;
  const parking = path.resolve(".test-data");
  if (!existsSync(parking)) mkdirSync(parking);
  for (const name of readdirSync(parking)) {
    if (name.startsWith(`${label}-`)) rmSync(path.join(parking, name), { recursive: true, force: true });
  }
  renameSync(source, path.join(parking, `${label}-${Date.now()}`));
}
