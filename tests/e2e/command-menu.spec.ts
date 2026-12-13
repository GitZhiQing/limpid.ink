import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { createArticle, origin, publishArticle, sameOrigin, session } from "./support";

test("撤销接口：发布后撤销，公开页面随之消失；跨站、未登录和过期凭证被拒绝", async ({ context, browser }) => {
  await session(context);
  const suffix = randomUUID().slice(0, 8);
  const draft = await createArticle(context.request, { title: `撤销验证 ${suffix}`, slug: `undo-${suffix}` });
  const published = await publishArticle(context.request, draft);
  expect(published.undo.id).toMatch(/^[0-9a-f-]{36}$/);
  expect(Date.parse(published.undo.expiresAt)).toBeGreaterThan(Date.now());
  const anonymous = await browser.newContext();
  try {
    expect((await anonymous.request.get(`${origin}/posts/undo-${suffix}`)).status()).toBe(200);
    expect((await anonymous.request.post(`${origin}/api/admin/undo/${published.undo.id}`, { headers: sameOrigin, data: {} })).status()).toBe(401);
    expect((await context.request.post(`/api/admin/undo/${published.undo.id}`, { headers: { Origin: "https://elsewhere.example" }, data: {} })).status()).toBe(403);
    const undone = await context.request.post(`/api/admin/undo/${published.undo.id}`, { headers: sameOrigin, data: {} });
    expect(undone.status()).toBe(200);
    expect(await undone.json()).toMatchObject({ kind: "article.publish", resourceId: draft.id });
    expect((await anonymous.request.get(`${origin}/posts/undo-${suffix}`)).status()).toBe(404);
    expect((await anonymous.request.get(`${origin}/api/posts/undo-${suffix}`)).status()).toBe(404);
    expect((await (await context.request.get(`/api/admin/posts/${draft.id}`)).json()).status).toBe("draft");
    expect((await context.request.post(`/api/admin/undo/${randomUUID()}`, { headers: sameOrigin, data: {} })).status()).toBe(404);
  } finally { await anonymous.close(); }
});

test("⌘K 命令面板：跳转页面、搜索内容；编辑器里留给“插入链接”", async ({ page, context }) => {
  await session(context);
  const faults: string[] = []; page.on("pageerror", error => faults.push(error.message));
  const suffix = randomUUID().slice(0, 8);
  const found = await createArticle(context.request, { title: `命令面板 ${suffix}`, slug: `command-${suffix}`, markdown: `正文提到了暗号 ${suffix}-secret。` });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/admin/posts");

  // The sidebar's search entry and the shortcut open the same menu; Esc closes it.
  await page.getByRole("complementary", { name: "侧栏" }).getByRole("button", { name: /^搜索/ }).click();
  const menu = page.getByRole("dialog", { name: "搜索与跳转" });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("combobox", { name: "搜索" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(page.getByRole("complementary", { name: "侧栏" }).getByRole("button", { name: /^搜索/ })).toBeFocused();
  await page.keyboard.press("Control+k");
  await expect(menu).toBeVisible();

  // Pages filter as you type, by name or by pinyin.
  await page.keyboard.type("shezhi");
  await expect(menu.getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/admin\/settings\/site$/);
  await expect(menu).toHaveCount(0);

  // Content: a match in the draft text shows the words around it and opens the editor.
  await page.keyboard.press("Control+k");
  await page.keyboard.type(`${suffix}-secret`);
  const hit = menu.getByRole("option", { name: new RegExp(`命令面板 ${suffix}`) });
  await expect(hit).toBeVisible();
  await expect(hit).toContainText(`${suffix}-secret`);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/admin/posts/${found.id}$`));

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
