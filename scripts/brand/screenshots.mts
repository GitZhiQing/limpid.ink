/**
 * README screenshots from the demo site (scripts/brand/demo.mts) on 127.0.0.1:3200:
 * the home page, an article and the editor. Written to docs/brand/screens/.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const base = "http://127.0.0.1:3200";
const out = path.resolve("docs", "brand", "screens");
mkdirSync(out, { recursive: true });
const env = JSON.parse(execFileSync(process.execPath, ["--import", "tsx", "scripts/brand/demo.mts", "env"], { encoding: "utf8" }));

const browser = await chromium.launch({ channel: process.platform === "win32" ? "msedge" : undefined });
const context = await browser.newContext({ viewport: { width: 1280, height: 820 }, deviceScaleFactor: 2 });
const page = await context.newPage();
const shot = async (name: string, options: { fullPage?: boolean; clipHeight?: number } = {}) => {
  await page.mouse.move(0, 0); await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(out, `${name}.png`), fullPage: options.fullPage ?? false, ...(options.clipHeight ? { clip: { x: 0, y: 0, width: 1280, height: options.clipHeight } } : {}) });
  console.log("saved", name);
};

await page.goto(`${base}/`, { waitUntil: "networkidle" }); await shot("home", { clipHeight: 800 });
await page.goto(`${base}/posts/one-sqlite-file`, { waitUntil: "networkidle" }); await shot("article", { clipHeight: 800 });

await page.goto(`${base}/admin/login`);
await page.fill("#login-email", env.email); await page.fill("#login-password", env.password);
await Promise.all([page.waitForURL("**/admin/posts"), page.click(".login-submit")]);
await page.waitForLoadState("networkidle");
// The split view: styled source on the left, the public layout on the right (at this width the
// article list folds away, as it does for anyone writing in split view on a laptop).
await page.evaluate(() => localStorage.setItem("limpid:editor-view", "split"));
await page.locator(".lk-list-item a", { hasText: "SQLite" }).first().click();
await page.waitForURL(/\/admin\/posts\/[0-9a-f-]{36}$/); await page.waitForLoadState("networkidle");
await page.waitForSelector(".cm-content"); await page.waitForSelector(".preview-pane[data-state=\"ready\"] h2");
await page.waitForTimeout(800);
await shot("editor");
await browser.close();
