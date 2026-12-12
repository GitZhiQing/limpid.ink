import { expect, test, type BrowserContext } from "@playwright/test";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { openDatabase } from "../../src/server/db";
import { createAuthentication } from "../../src/server/auth";
import { readConfig } from "../../src/server/config";

const origin = "http://127.0.0.1:3100";
async function session(context: BrowserContext) {
  const database = openDatabase(process.env.E2E_DATABASE_PATH!);
  try {
    const config = readConfig({ APP_URL: origin, DATABASE_PATH: process.env.E2E_DATABASE_PATH, AUTH_SECRET: process.env.E2E_AUTH_SECRET });
    const response = await createAuthentication(database, config).handler(new Request(`${origin}/api/auth/sign-in/email`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ email: process.env.E2E_ADMIN_EMAIL, password: process.env.E2E_ADMIN_PASSWORD }) }));
    expect(response.status).toBe(200);
    for (const cookie of response.headers.getSetCookie()) { const first = cookie.split(";")[0], equal = first.indexOf("="); await context.addCookies([{ name: first.slice(0, equal), value: first.slice(equal + 1), url: origin, httpOnly: true, sameSite: "Lax" }]); }
  } finally { database.sqlite.close(); }
}

// The page frame and the drawer (docs/technical-and-admin.md, "页面骨架" and "抽屉").
test("文章列表：抽屉打开、切换、地址、键盘，回收站与恢复", async ({ page, context }) => {
  test.setTimeout(120000);
  await session(context);
  const faults: string[] = []; page.on("pageerror", error => faults.push(error.message));
  const suffix = randomUUID().slice(0, 8);
  const made: { id: string; title: string }[] = [];
  for (const [index, publish] of [true, false, false].entries()) {
    let post = await (await context.request.post("/api/admin/posts", { headers: { Origin: origin }, data: {} })).json();
    const title = `抽屉验证 ${suffix} ${index}`;
    post = await (await context.request.put(`/api/admin/posts/${post.id}/draft`, { headers: { Origin: origin }, data: { expectedVersion: post.version, draft: { title, slug: `drawer-${suffix}-${index}`, markdown: "抽屉里的正文", categoryId: null, tagIds: [], pinned: false, publishedAt: null } } })).json();
    if (publish) post = await (await context.request.post(`/api/admin/posts/${post.id}/publish`, { headers: { Origin: origin }, data: { expectedVersion: post.version, revisionId: post.draft.id } })).json();
    made.push({ id: post.id, title });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/admin/posts");
  await page.getByRole("searchbox", { name: "搜索标题或地址" }).fill(`抽屉验证 ${suffix}`);
  await expect(page.locator(".post-table tbody tr")).toHaveCount(3);
  // Rows are 44px; the content and the drawer sit side by side at this width.
  expect(Math.round((await page.locator(".post-table tbody tr").first().boundingBox())!.height)).toBe(44);

  // Clicking a row (not its title) opens the drawer and writes the item into the address.
  const draftRow = page.locator(`tr[data-drawer-key="post:${made[1].id}"]`);
  await draftRow.locator(".cell-date").click();
  const drawer = page.getByRole("complementary", { name: `《${made[1].title}》详情` });
  await expect(drawer).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`\\?item=post%3A${made[1].id}$`));
  await expect(draftRow).toHaveAttribute("aria-current", "true");
  const drawerBox = (await page.locator(".admin-drawer-panel").boundingBox())!, listBox = (await page.locator(".post-table").boundingBox())!;
  expect(listBox.x + listBox.width).toBeLessThanOrEqual(drawerBox.x + 1);
  // Not a dialog: nothing dims and the list stays usable; another row swaps the drawer's contents.
  await expect(page.locator(".dialog-overlay")).toHaveCount(0);
  await page.locator(`tr[data-drawer-key="post:${made[0].id}"] .cell-date`).click();
  await expect(page.getByRole("complementary", { name: `《${made[0].title}》详情` })).toBeVisible();
  await expect(page.locator(".admin-drawer-panel")).toHaveCount(1);
  // ↓ moves to the next row (the list is newest first) while focus is not in a field.
  await page.locator(".admin-drawer-panel").focus();
  await page.keyboard.press("ArrowUp");
  await expect(page).toHaveURL(new RegExp(`\\?item=post%3A${made[1].id}$`));
  // A reload or a shared link opens the same drawer.
  await page.reload();
  await expect(drawer).toBeVisible();
  // The title still goes straight to the editor.
  await expect(page.locator(`tr[data-drawer-key="post:${made[1].id}"] a.post-title`)).toHaveAttribute("href", `/admin/posts/${made[1].id}/edit`);

  // A draft goes to the recycle bin from its drawer, with a confirmation; the drawer closes.
  await drawer.getByRole("button", { name: "移到回收站…", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "移到回收站", exact: true }).click();
  await expect(page.locator(".admin-notice")).toContainText(`《${made[1].title}》已移到回收站`);
  await expect(page.locator(".admin-drawer-panel")).toHaveCount(0);
  await expect(page.locator(".post-table tbody tr")).toHaveCount(2);
  // A published one offers to withdraw instead.
  await page.locator(`tr[data-drawer-key="post:${made[0].id}"] .cell-date`).click();
  await expect(page.locator(".admin-drawer-panel").getByRole("button", { name: "撤回文章…", exact: true })).toBeVisible();
  await expect(page.locator(".admin-drawer-panel").getByRole("button", { name: "移到回收站…", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.locator(`tr[data-drawer-key="post:${made[0].id}"] [data-drawer-trigger]`)).toBeFocused();
  await expect(page).toHaveURL(/\/admin\/posts$/);

  // The recycle bin is the last filter; there the drawer only offers to restore.
  await page.getByRole("button", { name: /^回收站/ }).click();
  await expect(page).toHaveURL(/\?view=recycled$/);
  const binRow = page.locator(`tr[data-drawer-key="post:${made[1].id}"]`);
  await binRow.getByRole("button", { name: `《${made[1].title}》详情` }).click();
  await page.locator(".admin-drawer-panel").getByRole("button", { name: "恢复到文章列表", exact: true }).click();
  await expect(page.locator(".admin-notice")).toContainText("已恢复到文章列表");
  // Opening a recycled article's editor address leads to the recycle bin with its drawer open.
  const third = made[2];
  const draftThree = await (await context.request.get(`/api/admin/posts/${third.id}`)).json();
  expect((await context.request.post(`/api/admin/posts/${third.id}/recycle`, { headers: { Origin: origin }, data: { expectedVersion: draftThree.version } })).status()).toBe(200);
  await page.goto(`/admin/posts/${third.id}/edit`);
  await expect(page).toHaveURL(new RegExp(`\\?view=recycled&item=post(%3A|:)${third.id}$`));
  await expect(page.getByRole("complementary", { name: `《${third.title}》详情` })).toContainText("在回收站里");

  // Narrow screens: the drawer fills the window (up to the reserved scrollbar strip, if the browser keeps
  // one, which then takes the drawer's white) and the page stays within it.
  await page.setViewportSize({ width: 390, height: 844 });
  const room = await page.evaluate(() => { const probe = document.createElement("div"); probe.style.cssText = "position:fixed;inset:0"; document.body.append(probe); const width = probe.getBoundingClientRect().width; probe.remove(); return width; });
  expect(Math.round((await page.locator(".admin-drawer-panel").boundingBox())!.width)).toBe(Math.round(room));
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)).toBe("rgb(255, 255, 255)");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: path.resolve(".test-data", "admin-drawer-390.png") });
  await page.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(page.locator(".admin-drawer-panel")).toHaveCount(0);
  expect(faults).toEqual([]);
});
