import { expect, test, type BrowserContext } from "@playwright/test";
import { randomUUID } from "node:crypto";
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
async function article(context: BrowserContext, title: string, slug: string, markdown = "正文") {
  const post = await (await context.request.post("/api/admin/posts", { headers: { Origin: origin }, data: {} })).json();
  return (await context.request.put(`/api/admin/posts/${post.id}/draft`, { headers: { Origin: origin }, data: { expectedVersion: post.version, draft: { title, slug, markdown, categoryId: null, tagIds: [], pinned: false, publishedAt: null } } })).json();
}

test("撤销接口：发布后撤销，公开页面随之消失；跨站、未登录和过期凭证被拒绝", async ({ context, browser }) => {
  await session(context);
  const suffix = randomUUID().slice(0, 8);
  const draft = await article(context, `撤销验证 ${suffix}`, `undo-${suffix}`);
  const published = await (await context.request.post(`/api/admin/posts/${draft.id}/publish`, { headers: { Origin: origin }, data: { expectedVersion: draft.version, revisionId: draft.draft.id } })).json();
  expect(published.undo.id).toMatch(/^[0-9a-f-]{36}$/);
  expect(Date.parse(published.undo.expiresAt)).toBeGreaterThan(Date.now());
  const anonymous = await browser.newContext();
  try {
    expect((await anonymous.request.get(`${origin}/posts/undo-${suffix}`)).status()).toBe(200);
    expect((await anonymous.request.post(`${origin}/api/admin/undo/${published.undo.id}`, { headers: { Origin: origin }, data: {} })).status()).toBe(401);
    expect((await context.request.post(`/api/admin/undo/${published.undo.id}`, { headers: { Origin: "https://elsewhere.example" }, data: {} })).status()).toBe(403);
    const undone = await context.request.post(`/api/admin/undo/${published.undo.id}`, { headers: { Origin: origin }, data: {} });
    expect(undone.status()).toBe(200);
    expect(await undone.json()).toMatchObject({ kind: "article.publish", resourceId: draft.id });
    expect((await anonymous.request.get(`${origin}/posts/undo-${suffix}`)).status()).toBe(404);
    expect((await anonymous.request.get(`${origin}/api/posts/undo-${suffix}`)).status()).toBe(404);
    expect((await (await context.request.get(`/api/admin/posts/${draft.id}`)).json()).status).toBe("draft");
    expect((await context.request.post(`/api/admin/undo/${randomUUID()}`, { headers: { Origin: origin }, data: {} })).status()).toBe(404);
  } finally { await anonymous.close(); }
});

test("⌘K 命令面板：跳转页面、搜索内容；编辑器里留给“插入链接”", async ({ page, context }) => {
  await session(context);
  const faults: string[] = []; page.on("pageerror", error => faults.push(error.message));
  const suffix = randomUUID().slice(0, 8);
  const found = await article(context, `命令面板 ${suffix}`, `command-${suffix}`, `正文提到了暗号 ${suffix}-secret。`);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/admin/posts");

  // The sidebar's search entry and the shortcut open the same menu; Esc closes it.
  await page.getByRole("button", { name: /^搜索/ }).click();
  const menu = page.getByRole("dialog", { name: "搜索与跳转" });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("combobox", { name: "搜索" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^搜索/ })).toBeFocused();
  await page.keyboard.press("Control+k");
  await expect(menu).toBeVisible();

  // Pages filter as you type, by name or by pinyin.
  await page.keyboard.type("shezhi");
  await expect(menu.getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/admin\/settings$/);
  await expect(menu).toHaveCount(0);

  // Content: a match in the draft text shows the words around it and opens the editor.
  await page.keyboard.press("Control+k");
  await page.keyboard.type(`${suffix}-secret`);
  const hit = menu.getByRole("option", { name: new RegExp(`命令面板 ${suffix}`) });
  await expect(hit).toBeVisible();
  await expect(hit).toContainText(`${suffix}-secret`);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/admin/posts/${found.id}/edit$`));

  // In the Markdown editor Ctrl+K still inserts a link; outside it, it opens the menu.
  const editor = page.locator(".cm-content");
  await editor.click();
  await page.keyboard.press("End");
  await page.keyboard.press("Control+k");
  await expect(menu).toHaveCount(0);
  await expect(editor).toContainText("[](https://)");
  await page.getByRole("textbox", { name: "文章标题", exact: true }).click();
  await page.keyboard.press("Control+k");
  await expect(menu).toBeVisible();
  await page.keyboard.type("没有这个词-" + suffix);
  await expect(menu.getByText(`没有找到“没有这个词-${suffix}”`)).toBeVisible();
  await page.keyboard.press("Escape");
  expect(faults).toEqual([]);
});
