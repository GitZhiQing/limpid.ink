import { randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "secrets"));
if (!existsSync(path.dirname(root))) throw new Error("密钥目录的父目录必须已存在，请先核对目标路径。");
if (!existsSync(root)) mkdirSync(root, { mode: 0o700 });
if (!lstatSync(root).isDirectory() || lstatSync(root).isSymbolicLink()) throw new Error("密钥目录必须是普通受保护目录。");
// The owner account is not a secret file: it is created in the browser on first start (/admin).
for (const name of ["auth-secret", "proxy-secret"]) {
  const filename = path.join(root, name);
  if (existsSync(filename)) { if (!lstatSync(filename).isFile() || lstatSync(filename).isSymbolicLink()) throw new Error("已有密钥不是普通文件，未覆盖。"); console.log(`保留已有密钥文件：${filename}`); continue; }
  writeFileSync(filename, randomBytes(48).toString("base64url"), { flag: "wx", mode: 0o600 });
  console.log(`已新建密钥文件（未显示内容）：${filename}`);
}
console.log("文件必须保留在Linux本地受保护磁盘，不提交、不放public；已有密钥和账号未重置。");
