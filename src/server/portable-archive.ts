import { gzipSync, gunzipSync } from "node:zlib";
import { AppError } from "./errors";

export const MAX_TRANSFER_BYTES = 128 * 1024 ** 2;
export type ArchiveFiles = Map<string, Buffer>;
export function safeArchiveName(name: string) {
  if (!name || Buffer.byteLength(name) > 100 || /^[/.]/.test(name) || /[\\:\x00-\x1f\x7f]/.test(name) || name.split("/").some(part => !part || part === "." || part === ".." || /[. ]$/.test(part) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(part))) throw new AppError(400, "UNSAFE_ARCHIVE", "文件包路径不安全；拒绝绝对路径、路径穿越、链接与设备文件。");
}
const octal = (value: number, width: number) => value.toString(8).padStart(width - 1, "0") + "\0";
// USTAR regular files only. No extraction library or filesystem path is trusted.
export function packArchive(files: ArchiveFiles) {
  const chunks: Buffer[] = []; let total = 0;
  for (const [name, data] of files) {
    safeArchiveName(name); total += data.length; if (total > MAX_TRANSFER_BYTES) throw new AppError(413, "TRANSFER_TOO_LARGE", "单次内容迁移包最多128MiB，请按文章分批导出。");
    const header = Buffer.alloc(512); header.write(name, 0, 100, "utf8"); header.write(octal(0o600, 8), 100); header.write(octal(0, 8), 108); header.write(octal(0, 8), 116); header.write(octal(data.length, 12), 124); header.write(octal(0, 12), 136); header.fill(32, 148, 156); header[156] = 48; header.write("ustar\0", 257); header.write("00", 263);
    const checksum = header.reduce((sum, byte) => sum + byte, 0); header.write(checksum.toString(8).padStart(6, "0") + "\0 ", 148);
    chunks.push(header, data, Buffer.alloc((512 - data.length % 512) % 512));
  }
  chunks.push(Buffer.alloc(1024)); return gzipSync(Buffer.concat(chunks), { level: 6 });
}
export function unpackArchive(data: Buffer): ArchiveFiles {
  let raw: Buffer;
  try { raw = gunzipSync(data, { maxOutputLength: MAX_TRANSFER_BYTES + 2 * 1024 ** 2 }); }
  catch { throw new AppError(400, "INVALID_ARCHIVE", "内容包不是有效 gzip，或解压大小超限。"); }
  const files: ArchiveFiles = new Map(), names = new Set<string>(); let offset = 0, total = 0;
  while (offset + 512 <= raw.length) {
    const header = raw.subarray(offset, offset + 512); if (header.every(byte => byte === 0)) { if (raw.subarray(offset).some(byte => byte !== 0)) throw new AppError(400, "INVALID_ARCHIVE", "文件包终点后有未允许的内容。"); return files; }
    const text = (start: number, size: number) => header.subarray(start, start + size).toString("utf8").split("\0")[0];
    const name = text(0, 100); safeArchiveName(name);
    if (!/^[0-7]+\0?$/.test(header.subarray(124, 136).toString().trim().replace(/\0+$/, "")) || text(345, 155) || ![0, 48].includes(header[156]) || text(157, 100)) throw new AppError(400, "UNSAFE_ARCHIVE", "内容包仅接受普通文件，不接受符号链接、硬链接、目录或扩展头。");
    const size = parseInt(text(124, 12).trim(), 8), expected = parseInt(text(148, 8).trim(), 8), copy = Buffer.from(header); copy.fill(32, 148, 156);
    if (!Number.isSafeInteger(size) || size < 0 || copy.reduce((sum, byte) => sum + byte, 0) !== expected || offset + 512 + size > raw.length) throw new AppError(400, "INVALID_ARCHIVE", "内容包校验和、文件大小或边界无效。");
    total += size; if (total > MAX_TRANSFER_BYTES || files.size >= 1500) throw new AppError(413, "TRANSFER_TOO_LARGE", "内容包文件数量或体积超限。");
    const key = name.toLowerCase(); if (names.has(key)) throw new AppError(400, "UNSAFE_ARCHIVE", "内容包存在重复或大小写冲突文件。"); names.add(key);
    files.set(name, Buffer.from(raw.subarray(offset + 512, offset + 512 + size))); offset += 512 + Math.ceil(size / 512) * 512;
  }
  throw new AppError(400, "INVALID_ARCHIVE", "内容包缺少完整结束标记。");
}
