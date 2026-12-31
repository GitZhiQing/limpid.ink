import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { createArticle, publishArticle, sameOrigin, session } from "./support";
import { artifact } from "../support/scratch";
import { auditArrows } from "./control-audit";

// One-level navigation, a separate category directory and a persistent article list.
test("分类目录筛选、同屏切换文章、行操作即时生效可撤销、统一回收站", async ({ page, context }) => {
  test.setTimeout(120000);
  await session(context);
  const faults: string[] = []; page.on("pageerror", error => faults.push(error.message));
  const suffix = randomUUID().slice(0, 8);
  const category = await (await context.request.post("/api/admin/taxonomy", { headers: sameOrigin, data: { kind: "category", name: `三栏${suffix}`, slug: `columns-${suffix}` } })).json();
  const published = await publishArticle(context.request, await createArticle(context.request, { title: `三栏 ${suffix} 公开`, slug: `col-${suffix}-a`, markdown: "公开的正文", categoryId: category.id }));
  const draft = await createArticle(context.request, { title: `三栏 ${suffix} 草稿`, slug: `col-${suffix}-b`, markdown: "草稿的正文，比较长的一段话，用来显示两行摘要。", categoryId: category.id });
  // The edit view keeps the list beside the editor; the split view sets it aside below 1760px.
  await page.addInitScript(() => localStorage.setItem("limpid:editor-view", "edit"));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/admin/posts");

  const sidebar = page.getByRole("complementary", { name: "侧栏" });
  await expect(sidebar.locator(".lk-rail-nav a")).toHaveText(["文章", "小记", "数据", "评论", "分类与标签", "素材", "回收站"]);
  await expect(sidebar.locator(".lk-rail-bottom a")).toHaveText(["设置"]);
  await sidebar.getByRole("link", { name: "分类与标签", exact: true }).click();
  const directory = page.locator(".lk-directory-list");
  await directory.getByRole("link", { name: new RegExp(`^三栏${suffix}`) }).click();
  await expect(page.locator(".lk-directory-preview h2")).toContainText(`三栏${suffix}`);
  const activeCategory = directory.locator(".lk-side-link[aria-current=page]");
  await expect(activeCategory).toHaveCSS("box-shadow", "none");
  // Selected rows use a low-opacity accent tint rather than the old fixed pale blue.
  await expect.poll(() => activeCategory.evaluate(element => getComputedStyle(element).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
  await expect(page.locator(".lk-directory-post")).toHaveCount(2);
  await page.getByRole("link", { name: "在文章页筛选" }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/posts\\?category=columns-${suffix}$`));
  const list = page.getByRole("navigation", { name: "文章列表" });
  await expect(list.getByRole("heading", { level: 2 })).toContainText(`三栏${suffix}`);
  await expect(list.locator(".lk-list-item")).toHaveCount(2);
  await expect(page.getByText("选一篇，或")).toBeVisible();

  // Opening an article keeps the list where it is (same element) and keeps the filter in the address.
  const marker = await list.evaluate(element => { (element as HTMLElement).dataset.probe = "kept"; return true; });
  expect(marker).toBe(true);
  await list.getByRole("link", { name: new RegExp(`三栏 ${suffix} 草稿`) }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/posts/${draft.id}\\?category=columns-${suffix}$`));
  await expect(page.getByRole("textbox", { name: "文章标题", exact: true })).toHaveValue(`三栏 ${suffix} 草稿`);
  const activePost = list.locator(".lk-list-item[aria-current=page] > .lk-list-link");
  await expect(activePost).toContainText("草稿");
  await expect(activePost).toHaveCSS("box-shadow", "none");
  await expect.poll(() => activePost.evaluate(element => getComputedStyle(element).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
  await list.getByRole("link", { name: new RegExp(`三栏 ${suffix} 公开`) }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/posts/${published.id}`));
  await expect(page.getByRole("textbox", { name: "文章标题", exact: true })).toHaveValue(`三栏 ${suffix} 公开`);
  expect(await list.evaluate(element => (element as HTMLElement).dataset.probe)).toBe("kept");
  await page.screenshot({ path: artifact("workspace-1440.png") });

  // The old editor address still works.
  await page.goto(`/admin/posts/${draft.id}/edit`);
  await expect(page).toHaveURL(new RegExp(`/admin/posts/${draft.id}$`));

  // Row menu: withdraw at once, no confirmation; the toast offers undo, which puts it back.
  await page.goto(`/admin/posts?category=columns-${suffix}`);
  await list.getByRole("button", { name: `《三栏 ${suffix} 公开》操作` }).click();
  await page.getByRole("menuitem", { name: "撤回" }).click();
  const toast = page.locator(".lk-toast");
  await expect(toast).toContainText(`《三栏 ${suffix} 公开》已撤回`);
  expect((await context.request.get(`/posts/col-${suffix}-a`)).status()).toBe(404);
  await toast.getByRole("button", { name: "撤销" }).click();
  await expect(toast).toContainText("已撤销");
  expect((await context.request.get(`/posts/col-${suffix}-a`)).status()).toBe(200);
  await expect(list.locator(".lk-list-item").filter({ hasText: "公开" })).toContainText("已发布");

  // Recycling the open draft returns to the list and puts it in the recycle bin.
  await list.getByRole("link", { name: new RegExp(`三栏 ${suffix} 草稿`) }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/posts/${draft.id}`));
  await list.getByRole("button", { name: `《三栏 ${suffix} 草稿》操作` }).click();
  await page.getByRole("menuitem", { name: "移到回收站" }).click();
  await expect(toast).toContainText("已移到回收站");
  await expect(page).toHaveURL(new RegExp(`/admin/posts\\?category=columns-${suffix}$`));
  await expect(list.locator(".lk-list-item")).toHaveCount(1);
  await expect(sidebar.getByRole("link", { name: "回收站", exact: true })).toHaveText("回收站");

  // The recycle bin lists it and restores it in one click; the old address leads there.
  await page.goto("/admin/posts?view=recycled");
  await expect(page).toHaveURL(/\/admin\/trash$/);
  const item = page.locator(".lk-trash-item").filter({ hasText: `三栏 ${suffix} 草稿` });
  await expect(item).toContainText(`/posts/col-${suffix}-b`);
  await item.getByRole("button", { name: `恢复《三栏 ${suffix} 草稿》` }).click();
  await expect(toast).toContainText("已恢复");
  await expect(item).toHaveCount(0);
  expect((await (await context.request.get(`/api/admin/posts/${draft.id}`)).json()).deletedAt).toBeNull();

  // The list widens into a table and back.
  await page.goto("/admin/posts");
  await list.getByRole("button", { name: "列表操作" }).click();
  await page.getByRole("menuitem", { name: "展开成表格" }).click();
  const table = page.getByRole("region", { name: "文章表格" });
  await expect(table.locator("tbody tr").filter({ hasText: `三栏 ${suffix} 公开` })).toContainText(`三栏${suffix}`);
  await table.getByRole("link", { name: `三栏 ${suffix} 公开` }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/posts/${published.id}$`));
  await expect(page.getByRole("navigation", { name: "文章列表" })).toBeVisible();

  // Narrow windows: the list is the page until an article is open, then the editor with a way back.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/admin/posts");
  await expect(page.getByRole("navigation", { name: "文章列表" })).toBeVisible();
  await expect(page.getByText("选一篇，或")).toBeHidden();
  await page.getByRole("navigation", { name: "文章列表" }).getByRole("link", { name: new RegExp(`三栏 ${suffix} 公开`) }).click();
  await expect(page.getByRole("navigation", { name: "文章列表" })).toBeHidden();
  // The way back is a button with a direction: a line icon and "文章", a background on hover, no underline.
  const back = page.getByRole("navigation", { name: "写作位置" }).getByRole("link", { name: "返回文章列表", exact: true });
  await expect(back).toHaveText("文章");
  await expect(back.locator("svg.icon")).toHaveCount(1);
  await auditArrows(page, "编辑器 390px");
  await back.click();
  await expect(page).toHaveURL(/\/admin\/posts$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await page.getByRole("button", { name: "打开后台菜单" }).click();
  await expect(page.getByRole("dialog", { name: "后台菜单" }).getByRole("link", { name: /^回收站/ })).toBeVisible();
  await page.screenshot({ path: artifact("workspace-390.png") });
  expect(faults).toEqual([]);
});
