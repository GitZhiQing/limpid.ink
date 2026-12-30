import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

// Development-only vendor step. Runtime uses local assets and never contacts Google.
// Unicode-range slicing supplied by the font provider is retained; no full-CJK preload.
const families = [
  { query: "Geist:wght@400;500;600;700", family: "Geist", local: "Geist", directory: "geist", name: "latin-sans" },
  { query: "Geist+Mono:wght@400;500;700", family: "Geist Mono", local: "Geist Mono", directory: "geistmono", name: "latin-mono" },
  { query: "Noto+Sans+SC:wght@400;500;700", family: "Noto Sans SC", local: "Limpid Sans SC", directory: "notosanssc", name: "sans" },
  { query: "Noto+Sans+Mono:wght@400;700", family: "Noto Sans Mono", local: "Limpid Mono", directory: "notosansmono", name: "mono" }
];
const root = path.resolve("public/fonts");
const sha = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");
async function fetchBytes(url: string) { const response = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36" }, signal: AbortSignal.timeout(60000) }); if (!response.ok) throw new Error(`字体来源返回 ${response.status}。`); const bytes = Buffer.from(await response.arrayBuffer()); if (bytes.length > 4 * 1024 ** 2) throw new Error("字体切片大小异常，未保存。"); return bytes; }
async function exclusive(name: string, bytes: Buffer | string) { const target = path.join(root, name); if (existsSync(target)) { if (sha(await readFile(target)) !== sha(bytes)) throw new Error(`已有字体产物 ${name} 内容不同，不覆盖。`); return; } await writeFile(target, bytes, { flag: "wx", mode: 0o644 }); }
const manifest: { family: string; source: string; path: string; bytes: number; sha256: string }[] = [];
await mkdir(root, { recursive: true });
let stylesheet = "/* Vendored Geist and Noto, SIL OFL 1.1. Local Unicode-range slices, font-display: swap. */\n";
for (const family of families) {
  const cssUrl = `https://fonts.googleapis.com/css2?family=${family.query}&display=swap`;
  let css = (await fetchBytes(cssUrl)).toString("utf8");
  const urls = [...new Set([...css.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+\.woff2)\)/g)].map(item => item[1]))];
  if (!urls.length || urls.length > 400) throw new Error("字体来源没有受控 WOFF2 切片。");
  const mappings = new Map<string, string>();
  // Four bounded downloads at a time; filenames are content-addressed and reproducible.
  for (let index = 0; index < urls.length; index += 4) await Promise.all(urls.slice(index, index + 4).map(async url => {
    const bytes = await fetchBytes(url); if (bytes.toString("ascii", 0, 4) !== "wOF2") throw new Error("字体文件不是 WOFF2。");
    const filename = `${family.name}-${sha(bytes).slice(0, 20)}.woff2`; await exclusive(filename, bytes); mappings.set(url, `/fonts/${filename}`); manifest.push({ family: family.local, source: url, path: `/fonts/${filename}`, bytes: bytes.length, sha256: sha(bytes) });
  }));
  for (const [url, local] of mappings) css = css.replaceAll(url, local);
  css = css.replaceAll(family.family, family.local);
  if (/https?:\/\//.test(css)) throw new Error("字体 CSS 仍含远程来源。");
  stylesheet += css + "\n";
  const licenseUrl = `https://raw.githubusercontent.com/google/fonts/main/ofl/${family.directory}/OFL.txt`;
  const license = existsSync(path.join(root, `${family.name}-OFL.txt`)) ? await readFile(path.join(root, `${family.name}-OFL.txt`)) : await fetchBytes(licenseUrl);
  if (!license.toString().includes("SIL OPEN FONT LICENSE Version 1.1")) throw new Error("字体授权文件未确认，停止交付。");
  await exclusive(`${family.name}-OFL.txt`, license);
}
// Slices are content-addressed and never overwritten; the aggregate stylesheet and manifest are
// regenerated when the family list changes.
await writeFile(path.join(root, "fonts.css"), stylesheet, "utf8");
await writeFile(path.join(root, "manifest.json"), JSON.stringify(manifest.sort((a, b) => a.path.localeCompare(b.path)), null, 2) + "\n", "utf8");
console.log(`已保存 ${manifest.length} 个本地 WOFF2 切片与${families.length}份字体许可；运行时无需联网，不预加载整套中文字库。`);
