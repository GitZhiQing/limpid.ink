import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { createArticle, publishArticle, sameOrigin, session } from "./support";
import { artifact } from "../support/scratch";
import { auditFocus } from "./control-audit";

// The property line under the title and the tag table's merge (6.3, 6.4).
test("属性行：分类数字键、标签行内输入与防重复、网址自动生成与手改", async ({ page, context }) => {
  test.setTimeout(120000);
  await session(context);
  const faults: string[] = []; page.on("pageerror", error => faults.push(error.message));
  const suffix = randomUUID().slice(0, 6);
  const make = async (kind: "category" | "tag", name: string) => (await (await context.request.post("/api/admin/taxonomy", { headers: sameOrigin, data: { kind, name } })).json());
  const first = await make("category", `属性甲${suffix}`), second = await make("category", `属性乙${suffix}`);
  const tool = await make("tag", `自托管${suffix}`);
  const article = await createArticle(context.request, { title: "", slug: "", markdown: `这篇讲自托管${suffix}的备份。` });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/admin/posts/${article.id}`);
  const title = page.getByRole("textbox", { name: "文章标题", exact: true });

  // The address follows the title.
  await title.fill("字体是文字的衣服");
  await expect.poll(async () => (await (await context.request.get(`/api/admin/posts/${article.id}`)).json()).draft.slug, { timeout: 15000 }).toBe("zi-ti-wen-zi-yi-fu");
  const options = page.getByRole("button", { name: "网址与置顶", exact: true });
  const bodyTop = () => page.locator(".markdown-surface").evaluate(el => el.getBoundingClientRect().top);
  await page.mouse.move(0, 0);
  await title.blur();
  const before = await bodyTop();
  await page.locator(".lk-heading").hover();
  expect(await bodyTop()).toBe(before);
  await expect(page.locator(".lk-slug-value")).toHaveCount(0);
  await options.click();
  await expect(page.locator(".lk-slug-mode")).toHaveText("自动");
  const pin = page.getByRole("checkbox", { name: "首页置顶" });
  await pin.check();
  await expect(options).toContainText("已置顶");
  await page.keyboard.press("Escape");
  await expect(options).toBeFocused();
  expect(await bodyTop()).toBe(before);
  await options.click();
  await expect(pin).toBeChecked();
  await pin.uncheck();
  await page.keyboard.press("Escape");
  await expect(page.locator(".lk-post-options")).toHaveCount(0);
  await expect(options).toBeFocused();

  // Tab from the title reaches the category; digits pick by position, 0 clears.
  await title.press("Tab");
  await expect(page.getByRole("button", { name: "分类：未分类" })).toBeFocused();
  await page.keyboard.press("Enter");
  const list = page.getByRole("listbox", { name: "分类" });
  // The picker's "新建分类…" fields focus like every other field. Esc closes the picker; Enter on the
  // category opens it again, for the digits.
  await list.getByRole("button", { name: "新建分类…" }).click();
  await expect(list.getByRole("textbox", { name: "新分类名称" })).toBeVisible();
  await auditFocus(page, "分类选择里新建分类", page.locator(".lk-category-create"));
  await page.getByRole("textbox", { name: "新分类名称" }).press("Escape");
  await expect(list).toHaveCount(0);
  // Closing returns focus asynchronously; wait for the trigger before continuing with the keyboard.
  await expect(page.getByRole("button", { name: "分类：未分类" })).toBeFocused();
  // Keyboard editing remains available without hovering over the heading.
  await page.keyboard.press("Tab");
  await expect(page.getByRole("combobox", { name: "添加标签" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator(".cm-content")).toBeFocused();
  await page.getByRole("button", { name: "分类：未分类" }).press("Enter");
  await expect(list).toBeVisible();
  const index = await list.getByRole("option").evaluateAll((options, name) => options.findIndex(option => option.textContent?.includes(name)), `属性乙${suffix}`);
  await page.keyboard.press(String(index + 1));
  await expect(page.getByRole("button", { name: `分类：属性乙${suffix}` })).toBeVisible();
  await expect.poll(async () => (await (await context.request.get(`/api/admin/posts/${article.id}`)).json()).draft.categoryId, { timeout: 15000 }).toBe(second.id);
  void first;

  // Tags: the text mentions one; typed pinyin initials find it; a really-the-same name picks it.
  await page.getByRole("button", { name: "添加标签" }).click();
  const field = page.getByRole("combobox", { name: "添加标签" });
  await expect(field).toBeFocused();
  await expect(page.getByRole("listbox", { name: "标签建议" })).toContainText("正文提到");
  await expect(page.getByRole("option", { name: new RegExp(`自托管${suffix}`) })).toBeVisible();
  await field.pressSequentially("ztg");
  await expect(page.getByRole("option").first()).toContainText(`自托管${suffix}`);
  await field.press("Enter");
  await expect(page.locator(".lk-tag")).toContainText([`#自托管${suffix}`]);
  await expect(page.locator(".lk-tag").getByRole("button", { name: `去掉标签 自托管${suffix}` })).toBeVisible();
  // A new tag: type, Enter (composing Enter only commits the characters).
  await field.dispatchEvent("compositionstart");
  await field.fill(`新标签${suffix}`);
  await field.press("Enter");
  await expect(page.locator(".lk-tag")).toHaveCount(1);
  await field.dispatchEvent("compositionend");
  await field.press("Enter");
  await expect(page.locator(".lk-tag")).toHaveCount(2);
  // Backspace on an empty field marks the last tag shown, a second one removes it.
  const last = (await page.locator(".lk-tag").last().textContent())!.replace(/^#/, "");
  await field.press("Backspace");
  await expect(page.locator(".lk-tag").last()).toHaveAttribute("data-marked");
  await field.press("Backspace");
  await expect(page.locator(".lk-tag")).toHaveCount(1);
  await expect(page.locator(".lk-tag")).not.toContainText(last);
  // Put back the one we want to keep if it was the last.
  if (last === `自托管${suffix}`) { await field.fill("ztg"); await field.press("Enter"); }
  // Remove the new one by its remove icon button.
  const newTag = page.locator(".lk-tag").filter({ hasText: `新标签${suffix}` });
  if (await newTag.count()) { await newTag.hover(); await newTag.getByRole("button", { name: `去掉标签 新标签${suffix}` }).click(); }
  await expect(page.locator(".lk-tag")).toContainText([`#自托管${suffix}`]);
  // Typing the name of an existing tag in another case offers no "创建".
  await field.fill(`  自托管${suffix} `);
  await expect(page.getByRole("option", { name: /^创建/ })).toHaveCount(0);
  await field.fill("");
  await expect.poll(async () => (await (await context.request.get(`/api/admin/posts/${article.id}`)).json()).draft.tagIds, { timeout: 15000 }).toEqual([tool.id]);
  await page.screenshot({ path: artifact("properties-1440.png") });

  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: `标签：自托管${suffix}` })).toBeVisible();
  expect(await bodyTop()).toBe(before);
  // The address typed by hand stays when the title changes; clearing it goes back to automatic.
  await options.click();
  await page.getByRole("button", { name: /^文章网址 / }).click();
  await page.getByRole("textbox", { name: "文章网址" }).fill(`fonts-${suffix}`);
  await page.getByRole("button", { name: "确定", exact: true }).click();
  await expect(page.locator(".lk-slug-text")).toHaveText(`fonts-${suffix}`);
  await page.keyboard.press("Escape");
  await expect(options).toHaveAttribute("aria-expanded", "false");
  await title.fill("换了标题");
  await expect.poll(async () => (await (await context.request.get(`/api/admin/posts/${article.id}`)).json()).draft.slug, { timeout: 15000 }).toBe(`fonts-${suffix}`);
  await options.click();
  await expect(page.locator(".lk-slug-mode")).toHaveText("手动");
  await page.getByRole("button", { name: /^文章网址 / }).click();
  await page.getByRole("button", { name: "改回自动" }).click();
  await expect.poll(async () => (await (await context.request.get(`/api/admin/posts/${article.id}`)).json()).draft.slug, { timeout: 15000 }).toBe("huan-le-biao-ti");
  // An address another article has is shown beside the address, naming it.
  const other = await createArticle(context.request, { title: `占用网址${suffix}`, slug: `taken-${suffix}` });
  // The panel stays open when changing the automatic address.
  await page.getByRole("button", { name: /^文章网址 / }).click();
  await page.getByRole("textbox", { name: "文章网址" }).fill(`taken-${suffix}`);
  await page.keyboard.press("Enter");
  await expect(page.locator(".lk-slug-error")).toContainText(`《${other.draft.title}》`);
  await page.keyboard.press("Escape");
  await expect(page.locator(".lk-heading .lk-slug-error")).toContainText(`《${other.draft.title}》`);
  await page.getByRole("button", { name: "修改网址", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "网址与置顶" })).toBeVisible();
  expect(faults).toEqual([]);
});

test("标签管理：可能重复成组列出，合并后前台旧网址名跳到新的，撤销恢复", async ({ page, context }) => {
  test.setTimeout(120000);
  await session(context);
  const suffix = randomUUID().slice(0, 6);
  const make = async (name: string, slug: string) => (await (await context.request.post("/api/admin/taxonomy", { headers: sameOrigin, data: { kind: "tag", name, slug } })).json());
  const many = await make(`Webpack${suffix}x`, `webpack-${suffix}-a`), few = await make(`Webpack${suffix}`, `webpack-${suffix}-b`);
  await publishArticle(context.request, await createArticle(context.request, { title: `多${suffix}`, slug: `many-${suffix}`, tagIds: [many.id] }));
  await publishArticle(context.request, await createArticle(context.request, { title: `多二${suffix}`, slug: `many2-${suffix}`, tagIds: [many.id] }));
  await publishArticle(context.request, await createArticle(context.request, { title: `少${suffix}`, slug: `few-${suffix}`, tagIds: [few.id] }));
  await page.goto("/admin/tags");
  await page.getByRole("button", { name: /^可能重复/ }).click();
  const group = page.locator(".lk-duplicate-group").filter({ hasText: `#Webpack${suffix}x` });
  await expect(group.locator(".lk-duplicate-names")).toContainText(`#Webpack${suffix}`);
  await expect(group.locator(".lk-duplicate-names")).toContainText("1 篇");
  await group.getByRole("button", { name: `合并到 #Webpack${suffix}x` }).click();
  await expect(page.locator(".lk-toast")).toContainText(`已把 1 个标签合并到 #Webpack${suffix}x`);
  // The old archive address redirects for good; the count includes the merged one.
  const moved = await context.request.get(`/archive?tag=webpack-${suffix}-b`, { maxRedirects: 0 });
  expect(moved.status()).toBe(308);
  expect(moved.headers().location).toContain(`tag=webpack-${suffix}-a`);
  const article = await page.context().newPage();
  await article.goto(`/posts/few-${suffix}`);
  await expect(article.locator(".article-meta")).toContainText(`Webpack${suffix}x`);
  await article.close();
  await page.getByRole("button", { name: /^已合并/ }).click();
  await expect(page.locator(`tr[data-item="tag:${few.id}"]`)).toContainText(`#Webpack${suffix}x`);
  // Split it off again: the old address works again.
  expect((await (await context.request.get("/api/admin/taxonomy?full=1")).json()).tags.find((item: { id: string }) => item.id === few.id).mergedInto).toBe(many.id);
  const mergedRow = page.locator(`tr[data-item="tag:${few.id}"]`);
  await mergedRow.getByRole("button", { name: `#Webpack${suffix} 的操作` }).click();
  await page.getByRole("menuitem", { name: "拆开" }).click();
  await expect(page.locator(".lk-toast")).toContainText("已拆开");
  expect((await context.request.get(`/archive?tag=webpack-${suffix}-b`, { maxRedirects: 0 })).status()).toBe(200);
});
