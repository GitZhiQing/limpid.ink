import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFileSync, renameSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { openReadonlyDatabase } from "../../src/server/db";
import { articleService } from "../../src/server/articles";
import { authSecret, databasePath, origin, owner, session } from "./support";
import { artifact } from "../support/scratch";

test("维护与备份接口拒绝匿名、异源及覆盖恢复输入", async ({ request }) => {
  const read = await request.get("/api/admin/backups");
  expect(read.status()).toBe(401); expect(read.headers()["cache-control"]).toContain("no-store");
  expect((await request.post("/api/admin/backups", { headers: { Origin: origin }, data: { action: "create" } })).status()).toBe(401);
  expect((await request.post("/api/admin/maintenance", { headers: { Origin: origin }, data: { action: "check" } })).status()).toBe(401);
  const page = await request.get("/admin/settings/maintenance", { maxRedirects: 0 }); expect(page.status()).toBe(307); expect(page.headers().location).toBe("/admin/login");
  expect((await request.post("/api/admin/backups", { headers: { Origin: "https://evil.example" }, data: { action: "create" } })).status()).toBe(403);
  expect((await request.get("/data/backups/manifest.json")).status()).toBe(404);
});

test("生产构建维护页：完整备份、失败路径、隔离恢复及窄屏键盘", async ({ page, context }) => {
  test.setTimeout(180000);
  const faults: string[] = []; page.on("pageerror", error => faults.push(error.message));
  await session(context);
  expect((await context.request.post("/api/admin/backups", { headers: { Origin: origin }, data: { action: "restore", id: "../../data/blog.sqlite", confirmIsolation: true, overwrite: true } })).status()).toBe(400);
  expect((await context.request.post("/api/admin/backups", { headers: { Origin: origin }, data: { action: "delete" } })).status()).toBe(400);
  const image = await sharp({ create: { width: 600, height: 400, channels: 3, background: "#8a9782" } }).png().toBuffer();
  const uploaded = await context.request.post("/api/admin/media", { headers: { Origin: origin, "Content-Type": "image/png", "X-Upload-ID": randomUUID(), "X-File-Name": "backup-browser.png" }, data: image });
  expect(uploaded.status()).toBe(201); const media = await uploaded.json();
  let post = await (await context.request.post("/api/admin/posts", { headers: { Origin: origin }, data: {} })).json();
  const draft = { title: "备份浏览器验证", slug: `backup-browser-${randomUUID().slice(0, 8)}`, markdown: `公开快照\n\n![独立媒体](/media/${media.id})`, categoryId: null, tagIds: [], pinned: false, publishedAt: null };
  post = await (await context.request.put(`/api/admin/posts/${post.id}/draft`, { headers: { Origin: origin }, data: { expectedVersion: post.version, draft } })).json();
  post = await (await context.request.post(`/api/admin/posts/${post.id}/publish`, { headers: { Origin: origin }, data: { expectedVersion: post.version, revisionId: post.draft.id } })).json();
  post = await (await context.request.put(`/api/admin/posts/${post.id}/draft`, { headers: { Origin: origin }, data: { expectedVersion: post.version, draft: { ...draft, markdown: "备份前的私人草稿" } } })).json();
  // Maintenance is one page of the settings: backups, the data check and the activity log, one under
  // another; it fits narrow screens. The heading says how backups stand; other browser tests share this
  // site, so allow either answer.
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/admin/settings/maintenance");
    await expect(page.getByRole("heading", { name: "维护", exact: true, level: 1 })).toBeVisible();
    await expect(page.locator(".maintenance-workspace").getByRole("heading", { level: 2 })).toHaveText(["备份", "数据检查", "操作记录"]);
    if (width === 1280) await expect(page.locator(".maintenance-status")).toHaveText(/^(还没有备份|最近一次备份 .+ · 共 \d+ 份)$/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${width}px`).toBeLessThanOrEqual(1);
    await page.screenshot({ path: artifact(`maintenance-${width}.png`), fullPage: true });
  }
  // The old addresses (and their ?tab=) lead to the matching part of a page.
  for (const [from, to] of [["/admin/maintenance?tab=audit", /\/admin\/settings\/maintenance#audit$/], ["/admin/maintenance?tab=sessions", /\/admin\/settings\/account#sessions$/], ["/admin/settings/checks", /\/admin\/settings\/maintenance#checks$/], ["/admin/settings/sessions", /\/admin\/settings\/account#sessions$/], ["/admin/settings/backups?item=x", /\/admin\/settings\/maintenance\?item=x$/], ["/admin/maintenance", /\/admin\/settings\/maintenance$/]] as const) {
    await page.goto(from); await expect(page).toHaveURL(to);
  }
  const create = page.getByRole("button", { name: "立即备份", exact: true });
  await create.focus(); await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "立即备份" })).toBeVisible();
  await page.keyboard.press("Escape"); await expect(create).toBeFocused();
  await create.click();
  const creating = page.waitForResponse(response => response.url().endsWith("/api/admin/backups") && response.request().method() === "POST");
  await page.getByRole("button", { name: "开始备份", exact: true }).click();
  const createdResponse = await creating; expect(createdResponse.status()).toBe(200); const created = await createdResponse.json();
  expect(created.verified).toBe(true); expect(created.root.startsWith(path.dirname(databasePath))).toBe(true);
  expect(JSON.stringify(created)).not.toContain(authSecret); expect(JSON.stringify(created)).not.toContain(owner.password);
  await expect(page.getByRole("heading", { name: "备份完成，已核对文件完好", exact: true })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const row = page.locator(`.backup-table tr[data-backup-id="${created.item.id}"]`);
  const opener = row.getByRole("button", { name: `备份操作 ${created.item.id}`, exact: true });
  const backupDrawer = page.locator(".lk-backup-pane");
  // Each backup's actions live in its pane, in the order of a recovery: check, make a copy, switch.
  const step = async (name: string) => { if (!(await backupDrawer.count())) await opener.click(); await backupDrawer.getByRole("button", { name, exact: true }).click(); };
  // A new backup is verified as part of creating it, and the list remembers that across reloads.
  await expect(row.locator(".status-badge")).toHaveText("已核对");
  await page.reload(); await expect(row.locator(".status-badge")).toHaveText("已核对");
  // The pane opens from the keyboard and closes with Escape, returning focus to the row's button.
  await opener.focus(); await page.keyboard.press("Enter");
  await expect(backupDrawer).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`\\?item=backup%3A${created.item.id}$`));
  await expect(backupDrawer).toContainText("现在的站点不会有任何变化");
  await page.keyboard.press("Escape"); await expect(backupDrawer).toHaveCount(0); await expect(opener).toBeFocused();
  const checking = page.waitForResponse(response => response.url().endsWith("/api/admin/backups") && response.request().method() === "POST");
  await step("核对是否完好");
  expect((await checking).status()).toBe(200); await expect(page.getByRole("heading", { name: "这份备份完好", exact: true })).toBeVisible();
  // Damage only this newly-created test backup, never the original media or development data.
  const thumbnail = path.join(created.root, "data", "uploads", media.id, "thumb.webp"), parked = path.join(path.dirname(databasePath), `parked-backup-thumb-${randomUUID()}.webp`);
  renameSync(thumbnail, parked);
  try {
    await step("核对是否完好");
    await expect(page.locator(".maintenance-workspace .management-error[role=alert]")).toContainText("校验未通过");
    await expect(page.getByRole("heading", { name: "这份备份完好", exact: true })).toHaveCount(0);
    await expect(row.locator(".status-badge")).toHaveText("核对未通过");
    await step("生成恢复副本…");
    await expect(page.getByRole("dialog", { name: "生成恢复副本" })).toContainText("不会");
    await page.getByRole("dialog").getByRole("button", { name: "生成恢复副本", exact: true }).click();
    await expect(page.locator(".maintenance-workspace .management-error[role=alert]")).toContainText("校验未通过");
  } finally { renameSync(parked, thumbnail); }
  post = await (await context.request.put(`/api/admin/posts/${post.id}/draft`, { headers: { Origin: origin }, data: { expectedVersion: post.version, draft: { ...draft, markdown: "备份之后继续写作" } } })).json();
  await step("生成恢复副本…");
  const restoring = page.waitForResponse(response => response.url().endsWith("/api/admin/backups") && response.request().method() === "POST");
  await page.getByRole("dialog").getByRole("button", { name: "生成恢复副本", exact: true }).click();
  const restoredResponse = await restoring; expect(restoredResponse.status()).toBe(200); const restored = await restoredResponse.json();
  await expect(page.getByRole("heading", { name: "恢复副本已生成，现在的站点没有变化", exact: true })).toBeVisible();
  await expect(page.locator(".maintenance-next-steps")).toContainText(`restore:preview -- --id ${restored.id}`);
  expect(restored.databasePath).not.toBe(databasePath); expect(restored.isolated).toBe(true);
  const copy = openReadonlyDatabase(restored.databasePath);
  try { expect(articleService(copy).getAdminArticle(post.id).draft.markdown).toBe("备份前的私人草稿"); expect(articleService(copy).getPublicPost(draft.slug).post?.markdown).toContain("公开快照"); expect((copy.sqlite.prepare("SELECT count(*) AS n FROM sessions").get() as { n: number }).n).toBe(0); }
  finally { copy.sqlite.close(); }
  expect(readFileSync(path.join(path.dirname(restored.databasePath), "uploads", media.id, "original.png")).equals(image)).toBe(true);
  expect((await (await context.request.get(`/api/admin/posts/${post.id}`)).json()).draft.markdown).toBe("备份之后继续写作");
  expect((await context.request.get("/api/admin/session")).status()).toBe(200);
  // Retention is stated in the "关于备份" pane; nothing is ever deleted from this page. On this narrow
  // window the backup's pane takes the page, so close it first.
  await page.keyboard.press("Escape"); await expect(page.locator(".lk-pane")).toHaveCount(0);
  await page.getByRole("button", { name: "关于备份", exact: true }).click();
  await expect(page.getByRole("region", { name: "关于备份" })).toContainText("建议保留范围内");
  // On this narrow window the pane takes the page and has "返回" at its top: an icon, no arrow character.
  const back = page.getByRole("region", { name: "关于备份" }).getByRole("button", { name: "返回", exact: true });
  await expect(back.locator("svg.icon")).toHaveCount(1);
  await page.keyboard.press("Escape");
  // The activity log, further down the same page, names what each entry is about and leaves sign-ins
  // out unless asked; it has caught up with what was just done.
  await page.locator("#audit").scrollIntoViewIfNeeded();
  await expect(page.locator(".audit-table")).toContainText("生成恢复副本");
  await expect(page.locator(".audit-table")).toContainText(`《${draft.title}》`);
  await expect(page.locator(".audit-table")).not.toContainText("登录");
  await page.getByLabel("包括登录记录").check(); await expect(page.locator(".audit-table")).toContainText("登录");
  // "详情" unfolds the full record under its own row, and folds it back.
  const firstDetails = page.locator(".audit-table").getByRole("button", { name: "详情", exact: true }).first();
  await firstDetails.click();
  await expect(page.locator(".audit-details-row")).toHaveCount(1);
  await expect(page.locator(".audit-details-row")).toContainText("操作代码");
  await page.locator(".audit-table").getByRole("button", { name: "收起", exact: true }).click();
  await expect(page.locator(".audit-details-row")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  expect(faults).toEqual([]);
});
