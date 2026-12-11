import { expect, test, type BrowserContext } from "@playwright/test";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, renameSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { openDatabase } from "../../src/server/db";
import { createAuthentication } from "../../src/server/auth";
import { readConfig } from "../../src/server/config";

const origin = "http://127.0.0.1:3100";
async function session(context: BrowserContext) {
  const database = openDatabase(process.env.E2E_DATABASE_PATH!);
  try {
    const config = readConfig({ APP_URL: origin, DATABASE_PATH: process.env.E2E_DATABASE_PATH, AUTH_SECRET: process.env.E2E_AUTH_SECRET });
    const response = await createAuthentication(database, config).handler(new Request(`${origin}/api/auth/sign-in/email`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ email: process.env.E2E_ADMIN_EMAIL, password: process.env.E2E_ADMIN_PASSWORD }) })); expect(response.status).toBe(200);
    for (const cookie of response.headers.getSetCookie()) { const first = cookie.split(";")[0], equal = first.indexOf("="); await context.addCookies([{ name: first.slice(0, equal), value: first.slice(equal + 1), url: origin, httpOnly: true, sameSite: "Lax" }]); }
  } finally { database.sqlite.close(); }
}

test("浏览器版本比较与三方合并真实保存，公开快照保持不变", async ({ page, context }) => {
  await session(context); const faults: string[] = []; page.on("pageerror", error => faults.push(error.message));
  let post = await (await context.request.post("/api/admin/posts", { headers: { Origin: origin }, data: {} })).json();
  const draft = { title: `版本合并-${randomUUID().slice(0, 8)}`, slug: `merge-${randomUUID().slice(0, 8)}`, markdown: "共同A\n共同B\n共同C", categoryId: null, tagIds: [], pinned: false, publishedAt: null };
  post = await (await context.request.put(`/api/admin/posts/${post.id}/draft`, { headers: { Origin: origin }, data: { expectedVersion: post.version, draft } })).json();
  const baseId = post.draft.id;
  post = await (await context.request.post(`/api/admin/posts/${post.id}/publish`, { headers: { Origin: origin }, data: { expectedVersion: post.version, revisionId: baseId } })).json();
  await page.goto(`/admin/posts/${post.id}/edit`);
  const editor = page.locator(".cm-content"); await expect(editor).toBeVisible();
  post = await (await context.request.put(`/api/admin/posts/${post.id}/draft`, { headers: { Origin: origin }, data: { expectedVersion: post.version, draft: { ...draft, markdown: "共同A\n共同B\n服务器C" } } })).json();
  // The autosave after this edit meets the newer server draft and stops at a conflict.
  await editor.fill("本地A\n共同B\n共同C");
  await expect(page.getByTestId("save-status")).toContainText("版本冲突");
  await page.getByRole("button", { name: "比较并合并冲突", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "合并版本冲突" })).toBeVisible();
  const merge = page.getByLabel("合并后 Markdown", { exact: true }); await expect(merge).toHaveValue("本地A\n共同B\n服务器C");
  await page.getByRole("button", { name: "确认保存合并草稿", exact: true }).click(); await expect(page.getByRole("dialog")).toHaveCount(0); await expect(editor).toContainText("服务器C");
  const saved = await (await context.request.get(`/api/admin/posts/${post.id}`)).json(); expect(saved.publishedRevisionId).toBe(baseId); expect(saved.draft.markdown).toBe("本地A\n共同B\n服务器C");
  const publicPost = await (await context.request.get(`/api/posts/${draft.slug}`)).json(); expect(publicPost.html).toContain("共同C"); expect(publicPost.html).not.toContain("本地A");
  await page.getByText("更多", { exact: true }).click(); await page.getByRole("button", { name: "版本历史", exact: true }).click();
  await page.getByRole("button", { name: "比较第 2 版与当前草稿", exact: true }).click(); await expect(page.getByRole("region", { name: "版本差异" })).toContainText("本地A");
  await page.setViewportSize({ width: 320, height: 900 }); expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  expect(faults).toEqual([]);
});

test("媒体修复、内容配图打包与导入、维护会话撤销闭环", async ({ page, context, browser }) => {
  test.setTimeout(180000); await session(context); page.on("dialog", dialog => dialog.accept());
  const suffix = randomUUID().slice(0, 8), image = await sharp({ create: { width: 800, height: 600, channels: 3, background: "#869780" } }).png().toBuffer();
  const upload = await context.request.post("/api/admin/media", { headers: { Origin: origin, "Content-Type": "image/png", "X-Upload-ID": randomUUID(), "X-File-Name": `repair-${suffix}.png` }, data: image }); expect(upload.status()).toBe(201); const media = await upload.json();
  const root = path.join(path.dirname(process.env.E2E_DATABASE_PATH!), "uploads", media.id), thumb = path.join(root, "thumb.webp"), parked = path.join(root, "thumb-before-repair.webp"); renameSync(thumb, parked);
  await page.goto("/admin/media"); await page.getByRole("button", { name: `查看 repair-${suffix}.png`, exact: true }).click(); await page.getByText("文件检查与修复", { exact: true }).click();
  await expect(page.locator(".media-repair-tools")).toContainText("缺失或大小不匹配");
  await page.getByRole("button", { name: "重建派生图", exact: true }).click(); await expect(page.locator(".media-repair-tools [role=status]")).toContainText("已修复");
  expect(readFileSync(parked).length).toBeGreaterThan(0); expect(createHash("sha256").update(await (await context.request.get(`/media/${media.id}`)).body()).digest("hex")).toBe(createHash("sha256").update(image).digest("hex"));
  await page.locator(".admin-drawer-panel").getByRole("button", { name: "关闭", exact: true }).click();
  await expect(page.locator(".admin-drawer-panel")).toHaveCount(0);
  let post = await (await context.request.post("/api/admin/posts", { headers: { Origin: origin }, data: {} })).json();
  const draft = { title: `打包文章-${suffix}`, slug: `package-${suffix}`, markdown: `公开配图\n\n![历史图注](/media/${media.id} "独立图注")`, categoryId: null, tagIds: [], pinned: false, publishedAt: null };
  post = await (await context.request.put(`/api/admin/posts/${post.id}/draft`, { headers: { Origin: origin }, data: { expectedVersion: post.version, draft } })).json();
  post = await (await context.request.post(`/api/admin/posts/${post.id}/publish`, { headers: { Origin: origin }, data: { expectedVersion: post.version, revisionId: post.draft.id } })).json();
  // "导入与导出" sits beside "新建文章" and opens a drawer beside the list; the list stays where it is.
  await page.goto("/admin/posts"); const transferToggle = page.getByRole("button", { name: "导入与导出", exact: true });
  await expect(transferToggle).toHaveAttribute("aria-expanded", "false"); await expect(page.locator(".content-transfer")).toHaveCount(0);
  const listTop = (await page.locator(".post-table").boundingBox())!.y;
  await transferToggle.click(); await expect(page.locator(".content-transfer")).toBeVisible();
  await expect(transferToggle).toHaveAttribute("aria-expanded", "true");
  expect((await page.locator(".post-table").boundingBox())!.y).toBe(listTop);
  await page.locator(".content-transfer details").first().locator("summary").click(); await page.locator(".content-transfer").getByLabel(draft.title, { exact: true }).check();
  const download = page.waitForEvent("download"); await page.getByRole("button", { name: "导出公开文章＋配图", exact: true }).click(); const archive = await download; const bytes = readFileSync((await archive.path())!);
  await page.getByLabel("导入 Markdown 与配图或 tar.gz 文件", { exact: true }).setInputFiles({ name: "roundtrip.tar.gz", mimeType: "application/gzip", buffer: bytes });
  await page.getByRole("button", { name: "检查导入内容", exact: true }).click(); await expect(page.locator(".import-plan")).toContainText("1 篇文章、1 张配图"); await expect(page.locator(".import-plan")).toContainText("同名已避让");
  await page.getByRole("button", { name: "确认仅导入为草稿", exact: true }).click(); await expect(page.locator(".content-transfer [role=status]")).toContainText("已导入 1 篇新草稿");
  // Closing keeps the import result; reopening shows it again.
  await page.keyboard.press("Escape"); await expect(page.locator(".content-transfer")).toHaveCount(0); await expect(transferToggle).toBeFocused();
  await transferToggle.click(); await expect(page.locator(".content-transfer [role=status]")).toContainText("已导入 1 篇新草稿");
  const articles = (await (await context.request.get("/api/admin/posts")).json()).items; const imported = articles.find((item: { title: string; id: string }) => item.title === draft.title && item.id !== post.id); expect(imported.status).toBe("draft");
  await page.goto(`/posts/${draft.slug}`); await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", `${origin}/posts/${draft.slug}`); expect((await (await context.request.get("/rss.xml")).text())).toContain("公开配图"); expect((await (await context.request.get("/sitemap.xml")).text())).toContain(`/posts/${draft.slug}`);
  let note = await (await context.request.post("/api/admin/moments", { headers: { Origin: origin }, data: { id: randomUUID(), text: "永久地址公开小记", images: [{ mediaId: media.id, alt: "公开描述", caption: "公开图注", source: "" }] } })).json();
  note = await (await context.request.post(`/api/admin/moments/${note.id}/publish`, { headers: { Origin: origin }, data: { expectedVersion: note.version } })).json();
  note = await (await context.request.put(`/api/admin/moments/${note.id}`, { headers: { Origin: origin }, data: { expectedVersion: note.version, text: "永久地址私人草稿", images: [] } })).json();
  await page.goto(`/moments/${note.id}`); await expect(page.locator(".moment")).toContainText("永久地址公开小记"); await expect(page.locator(".article-end .reading-return")).toHaveText("← 返回小记"); await expect(page.locator(".moment")).not.toContainText("私人草稿"); await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", `${origin}/moments/${note.id}`);
  expect((await (await context.request.get("/rss.xml")).text())).toContain(`/moments/${note.id}`);
  await context.request.post(`/api/admin/moments/${note.id}/unpublish`, { headers: { Origin: origin }, data: { expectedVersion: note.version } }); expect((await context.request.get(`/moments/${note.id}`)).status()).toBe(404);
  // Data check: the tab runs it and the heading and the tab marker update to the result.
  await page.goto("/admin/maintenance?tab=checks"); await page.getByRole("button", { name: "检查站点数据", exact: true }).click(); await expect(page.getByRole("heading", { name: "检查完成，数据完好", exact: true })).toBeVisible();
  await expect(page.locator(".maintenance-status")).toContainText("数据检查正常"); await expect(page.locator(".maintenance-check-state")).toContainText("上次检查正常");
  await expect(page.getByRole("tab", { name: /^数据检查/ }).locator(".maintenance-tab-flag")).toHaveCount(0);
  const other = await browser.newContext(); await session(other);
  try {
    await page.reload(); await expect(page.locator(".maintenance-status")).toContainText(/另有 \d+ 个设备登录中/);
    await page.getByRole("tab", { name: /^登录设备/ }).click(); await expect(page.locator(".session-table")).toContainText("当前设备");
    await page.getByRole("button", { name: "让其他设备全部退出", exact: true }).click(); await page.getByRole("button", { name: "确认退出", exact: true }).click(); await expect(page.getByRole("dialog")).toHaveCount(0);
    expect((await other.request.get(`${origin}/api/admin/session`)).status()).toBe(401); expect((await context.request.get("/api/admin/session")).status()).toBe(200);
    await expect(page.locator(".maintenance-status")).toContainText("只有当前设备登录");
    await page.getByRole("tab", { name: /^操作记录/ }).click(); await page.getByRole("combobox", { name: "操作", exact: true }).selectOption("session.revoke"); await expect(page.locator(".audit-table")).toContainText("让设备退出登录"); await expect(page.locator(".audit-table")).toContainText("其他全部设备");
  } finally { await other.close(); }
  await page.setViewportSize({ width: 320, height: 900 }); expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: path.resolve(".test-data", "maintenance-records-320.png"), fullPage: true });
});
