import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFileSync, renameSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { openReadonlyDatabase } from "../../src/server/db";
import { articleService } from "../../src/server/articles";
import { backupService } from "../../src/server/backups";
import { readConfig } from "../../src/server/config";
import { unpackArchive } from "../../src/server/portable-archive";
import { fullDateTime } from "../../src/lib/admin-format";
import { authSecret, createArticle, databasePath, origin, publishArticle, sameOrigin, session, uploadImage } from "./support";
import { artifact } from "../support/scratch";

test("备份接口保留访问限制，网页只提供时间和创建操作", async ({ request, context }) => {
  const read = await request.get("/api/admin/backups");
  expect(read.status()).toBe(401); expect(read.headers()["cache-control"]).toContain("no-store");
  expect((await request.post("/api/admin/backups", { headers: sameOrigin, data: { action: "create" } })).status()).toBe(401);
  expect((await request.post("/api/admin/maintenance", { headers: sameOrigin, data: { action: "check" } })).status()).toBe(401);
  const page = await request.get("/admin/settings/maintenance", { maxRedirects: 0 });
  expect(page.status()).toBe(307); expect(page.headers().location).toBe("/admin/login");
  expect((await request.post("/api/admin/backups", { headers: { Origin: "https://elsewhere.example" }, data: { action: "create" } })).status()).toBe(403);
  expect((await request.get("/data/backups/manifest.json")).status()).toBe(404);
  await session(context);
  const id = `backup-20261214T000000000Z-${randomUUID()}`;
  for (const data of [{ action: "verify", id }, { action: "restore", id, confirmIsolation: true }, { action: "retention" }, { action: "delete" }, { action: "create", id }]) {
    expect((await context.request.post("/api/admin/backups", { headers: sameOrigin, data })).status()).toBe(400);
  }
  for (const view of ["checks", "overview", "audit"]) expect((await context.request.get(`/api/admin/maintenance?view=${view}`)).status()).toBe(400);
  expect(Object.keys(await (await context.request.get("/api/admin/backups")).json())).toEqual(["latestAt"]);
});

test("设置单页：旧入口、未保存状态、导出和备份失败重试", async ({ page, context }) => {
  await session(context);
  for (const [from, to] of [
    ["/admin/maintenance?tab=sessions", "/admin/settings/account#sessions"],
    ["/admin/settings/sessions", "/admin/settings/account#sessions"],
    ...["/admin/maintenance", "/admin/maintenance?tab=audit", "/admin/settings/maintenance#checks", "/admin/settings/checks", "/admin/settings/audit", "/admin/settings/backups?item=x"].map(from => [from, "/admin/settings/site#data"])
  ]) {
    await page.goto(from); await expect(page).toHaveURL(origin + to);
  }
  const create = page.getByRole("button", { name: "立即备份", exact: true });
  const start = page.getByRole("button", { name: "开始备份", exact: true });
  await expect(page.locator(".lk-settings-nav, .backup-table, .maintenance-workspace, .audit-table")).toHaveCount(0);
  await expect(page.locator("#data button")).toHaveText(["导出 Markdown", "立即备份"]);
  await page.getByLabel("站名", { exact: true }).fill("尚未保存");
  await expect(create).toBeDisabled();
  await page.getByRole("button", { name: "撤销修改" }).click();
  await expect(create).toBeEnabled();
  await create.focus(); await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "立即备份" })).toBeVisible();
  await page.keyboard.press("Escape"); await expect(create).toBeFocused();
  await page.route("**/api/admin/backups", route => route.request().method() === "POST"
    ? route.fulfill({ status: 503, json: { error: { message: "备份目录暂时不可用" } } }) : route.continue());
  await create.click(); await start.click();
  await expect(page.getByRole("dialog").getByRole("alert")).toHaveText("备份目录暂时不可用");
  await expect(start).toBeEnabled(); await page.keyboard.press("Escape");
  await page.route("**/api/admin/transfer?scope=all", route => route.fulfill({ status: 413, json: { error: { message: "导出超限。" } } }));
  await page.getByRole("button", { name: "导出 Markdown" }).click();
  await expect(page.locator("#data [role=alert]")).toContainText("分批选择");
  await expect(page.getByRole("button", { name: "保存", exact: true })).toBeDisabled();
});

test("设置数据管理：导出包含草稿与配图，备份自动校验，服务器独立恢复", async ({ page, context }) => {
  test.setTimeout(180000);
  const faults: string[] = []; page.on("pageerror", error => faults.push(error.message));
  await session(context);
  const { request } = context;
  const image = await sharp({ create: { width: 600, height: 400, channels: 3, background: "#8a9782" } }).png().toBuffer();
  const media = await uploadImage(request, "backup-browser.png", image, "image/png");
  const draft = { title: "备份浏览器验证", slug: `backup-browser-${randomUUID().slice(0, 8)}`, markdown: `公开快照\n\n![独立媒体](/media/${media.id})`, categoryId: null, tagIds: [], pinned: false, publishedAt: null };
  const published = await publishArticle(request, await createArticle(request, draft));
  const edit = async (version: number, markdown: string) => (await request.put(`/api/admin/posts/${published.id}/draft`, { headers: sameOrigin, data: { expectedVersion: version, draft: { ...draft, markdown } } })).json();
  const post = await edit(published.version, "备份前的私人草稿");
  const settings = async () => (await (await request.get("/api/admin/settings")).json()).version;
  const version = await settings();
  await page.goto("/admin/settings/site#data");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "导出 Markdown" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("limpid-all.tar.gz");
  const archive = unpackArchive(readFileSync((await file.path())!));
  expect(archive.get(`posts/${post.draft.id}.md`)?.toString()).toContain("备份前的私人草稿");
  expect(archive.get(`posts/${published.draft.id}.md`)?.toString()).toContain("公开快照");
  expect(archive.get(`media/${media.id}.png`)?.equals(image)).toBe(true);
  expect([...archive.keys()].every(key => /^(posts\/|media\/|manifest\.json$)/.test(key))).toBe(true);
  await page.getByRole("button", { name: "立即备份" }).click();
  const creating = page.waitForResponse(response => response.url().endsWith("/api/admin/backups") && response.request().method() === "POST");
  await page.getByRole("button", { name: "开始备份" }).click();
  const response = await creating;
  expect(response.status()).toBe(200);
  const created = await response.json();
  expect(created).toEqual({ item: { id: expect.any(String), createdAt: expect.any(String) }, verified: true, auditRecorded: true });
  await expect(page.locator(".lk-toast")).toContainText("校验通过");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("#data")).toContainText(fullDateTime(created.item.createdAt));
  expect(await settings()).toBe(version);
  expect(await (await request.get("/api/admin/backups")).json()).toEqual({ latestAt: created.item.createdAt });
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 900 }); await page.reload();
    await expect(page.locator("#data")).toContainText(fullDateTime(created.item.createdAt));
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${width}px`).toBeLessThanOrEqual(1);
    await page.screenshot({ path: artifact(`settings-data-${width}.png`), fullPage: true });
  }
  // The web app never receives file paths. Exercise the host recovery service against test data only.
  const root = path.dirname(databasePath);
  const service = backupService(null, readConfig({ APP_URL: origin, DATABASE_PATH: databasePath, AUTH_SECRET: authSecret, BACKUP_ROOT: path.join(root, "backups"), RESTORE_ROOT: path.join(root, "restore-checks") }));
  const id = created.item.id;
  const thumbnail = path.join(service.root, id, "data", "uploads", media.id, "thumb.webp");
  const parked = path.join(root, `parked-backup-thumb-${randomUUID()}.webp`);
  renameSync(thumbnail, parked);
  try {
    await expect(service.verify(id)).rejects.toMatchObject({ code: "BACKUP_FILES_CHANGED" });
    await expect(service.restore(id)).rejects.toMatchObject({ code: "BACKUP_FILES_CHANGED" });
  } finally { renameSync(parked, thumbnail); }
  await edit(post.version, "备份之后继续写作");
  const restored = await service.restore(id);
  expect(restored.isolated).toBe(true); expect(restored.databasePath).not.toBe(databasePath);
  const copy = openReadonlyDatabase(restored.databasePath);
  try {
    expect(articleService(copy).getAdminArticle(post.id).draft.markdown).toBe("备份前的私人草稿");
    expect(articleService(copy).getPublicPost(draft.slug).post?.markdown).toContain("公开快照");
    expect(copy.sqlite.prepare("SELECT count(*) FROM sessions").pluck().get()).toBe(0);
  } finally { copy.sqlite.close(); }
  expect(readFileSync(path.join(path.dirname(restored.databasePath), "uploads", media.id, "original.png")).equals(image)).toBe(true);
  expect((await (await request.get(`/api/admin/posts/${post.id}`)).json()).draft.markdown).toBe("备份之后继续写作");
  expect(faults).toEqual([]);
});
