import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { createArticle, publishArticle, sameOrigin, session } from "./support";
import { artifact } from "../support/scratch";

test("换行设置：不改原文，在分栏、发布页、单篇接口和 RSS 中同步切换", async ({ page, context }) => {
  const { request } = context;
  await session(context);
  const original = await (await request.get("/api/admin/settings")).json();
  const suffix = randomUUID().slice(0, 8);
  const first = `测试文本${suffix}`;
  const markdown = `${first}\n第二行\n\n读**《小王子》**时`;
  const article = await publishArticle(request, await createArticle(request, { title: `换行 ${suffix}`, slug: `breaks-${suffix}`, markdown }));
  const saved = async () => (await (await request.get(`/api/admin/posts/${article.id}`)).json()).draft;
  const api = async () => (await (await request.get(`/api/posts/${article.slug}`)).json()).html as string;
  const preview = page.locator(".preview-shell .prose");
  const reader = await context.newPage();
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/admin/posts/${article.id}`);
    await page.getByRole("button", { name: "分栏", exact: true }).click();
    await expect(preview.locator("p")).toHaveCount(3);
    await expect(preview.locator("br")).toHaveCount(0);
    const html = await api(), rss = await (await request.get("/rss.xml")).text();
    expect(html).toContain(`<p>${first}</p>`);
    expect(html).toContain("<p>第二行</p>");
    expect(html).toContain("读<strong>《小王子》</strong>时");
    expect(rss).toContain(`&lt;p&gt;${first}&lt;/p&gt;`);
    expect(rss).toContain("读&lt;strong&gt;《小王子》&lt;/strong&gt;时");
    await reader.goto(`/posts/${article.slug}`);
    await expect(reader.locator(".prose p")).toHaveCount(3);
    await expect(reader.locator(".prose p br")).toHaveCount(0);
    await expect(reader.locator(".prose strong")).toHaveText("《小王子》");
    const toggle = page.getByRole("switch", { name: "严格换行", exact: true });
    const chooseStrict = async () => {
      await page.getByRole("button", { name: "更多操作" }).click();
      const menuItem = page.getByRole("menuitem", { name: /^严格换行/ });
      await expect(menuItem).toContainText("已关闭");
      await menuItem.click();
      await expect(toggle).not.toBeChecked();
      await expect(toggle).toHaveAccessibleDescription(/单个换行直接分段/);
      await toggle.check();
      await expect(toggle).toHaveAccessibleDescription(/单个换行视为空格/);
    };
    await chooseStrict();
    await page.getByRole("button", { name: "取消", exact: true }).click();
    await expect(preview.locator("p")).toHaveCount(3);
    await expect(preview.locator("br")).toHaveCount(0);
    await chooseStrict();
    await page.getByRole("button", { name: "应用到全站" }).click();
    await expect(preview.locator("br")).toHaveCount(0);
    await expect(preview.locator("p")).toHaveCount(2);
    expect(await saved()).toMatchObject({ markdown, id: article.draft.id });
    await reader.reload();
    await expect(reader.locator(".prose p br")).toHaveCount(0);
    await expect(reader.locator(".prose p")).toHaveCount(2);
    expect(await api()).not.toContain("<br>");
    expect(await (await request.get("/rss.xml")).text()).not.toContain(first + "&lt;br&gt;");
    await page.getByRole("button", { name: "编辑", exact: true }).click();
    await page.locator(".cm-line").last().click();
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.insertText("另起一段");
    await page.keyboard.press("ControlOrMeta+s");
    await expect.poll(async () => (await saved()).markdown).toBe(markdown + "\n\n另起一段");
    await page.goto("/admin/settings/site#writing");
    await expect(toggle).toBeChecked();
    for (const width of [1440, 320]) {
      await page.setViewportSize({ width, height: 800 });
      const compact = await page.locator("#writing").evaluate(element => ({ height: element.clientHeight, overflow: element.scrollWidth - element.clientWidth }));
      expect(compact.height).toBeLessThanOrEqual(44);
      expect(compact.overflow).toBeLessThanOrEqual(1);
    }
    await toggle.uncheck();
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await expect(page.locator(".management-save-status")).toContainText("已保存");
    await reader.reload();
    // The reader sees the last published revision; draft edits ("另起一段") appear in the preview only.
    await expect(reader.locator(".prose p")).toHaveCount(3);
    await expect(reader.locator(".prose p br")).toHaveCount(0);
    expect(await api()).toContain(`<p>${first}</p>`);
    expect(await api()).not.toContain("<br>");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/admin/posts/${article.id}`);
    const edited = markdown + "\n\n另起一段";
    await page.getByRole("button", { name: "编辑", exact: true }).click();
    await page.locator(".cm-line").last().click();
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.insertText("另起一行");
    await page.keyboard.press("ControlOrMeta+s");
    await expect.poll(async () => (await saved()).markdown).toBe(edited + "\n另起一行");
    await page.getByRole("button", { name: "分栏", exact: true }).click();
    await expect(preview.locator("p")).toHaveCount(5);
    await expect(preview.locator("br")).toHaveCount(0);
    await page.locator(".cm-line").last().click();
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.insertText("分栏换行");
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.insertText("强制换行");
    await page.keyboard.press("ControlOrMeta+s");
    await expect.poll(async () => (await saved()).markdown).toBe(edited + "\n另起一行\n分栏换行  \n强制换行");
    await expect(preview.locator("br")).toHaveCount(1);
    await expect(preview.locator("p")).toHaveCount(6);
  } finally {
    await reader.close();
    const current = await (await request.get("/api/admin/settings")).json();
    if (current.values.lineBreaks !== original.values.lineBreaks) {
      expect((await request.put("/api/admin/settings", { headers: sameOrigin, data: { expectedVersion: current.version, values: original.values } })).status()).toBe(200);
    }
  }
});

test("固定关于页：复用文章工作区，草稿私有，更新后只改变 /about", async ({ page, context, request: reader }) => {
  await session(context);
  const { request } = context;
  const about = async () => (await (await request.get("/api/admin/about")).json()) as { version: number; markdown: string; changed: boolean };
  const original = await about();
  const posts = async () => (await (await request.get("/api/admin/posts?status=all")).json()).items.map((item: { id: string }) => item.id);
  const ids = await posts();
  const tag = `我的介绍${randomUUID().slice(0, 8)}`;
  const markdown = `**${tag}**:关于我\n单换行第二段\n\n## 写作缘起\n\n这种情况下，**人类如何自处？**在 AI 那里寻找答案。`;
  const body = page.locator(".cm-content");
  const update = page.getByRole("button", { name: "更新公开版", exact: true });
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/admin/posts");
    const entry = page.getByRole("navigation", { name: "文章列表" }).getByRole("link", { name: /^关于/ });
    await expect(entry).toHaveAttribute("href", "/admin/posts/about");
    await entry.click();
    await expect(entry).toHaveAttribute("aria-current", "page");
    await expect(page.locator(".lk-about-title")).toHaveText("关于");
    await expect(page.getByRole("textbox", { name: "文章标题" })).toHaveCount(0);
    const bar = page.locator(".editor-bar");
    const publicLink = bar.getByRole("link", { name: "查看公开版" });
    await expect(publicLink).toHaveAttribute("href", "/about");
    await expect(bar.locator(".editor-published")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(bar.getByTestId("save-status")).toHaveCSS("position", "absolute");
    const centerOffset = await bar.evaluate(element => {
      const outer = element.getBoundingClientRect(), modes = element.querySelector(".editor-modes")!.getBoundingClientRect();
      return Math.abs((modes.left + modes.right - outer.left - outer.right) / 2);
    });
    expect(centerOffset).toBeLessThanOrEqual(1);
    await page.getByRole("button", { name: "更多操作" }).click();
    await expect(page.getByRole("menuitem", { name: /撤回|移到回收站|版本历史/ })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await body.click(); await body.press("ControlOrMeta+a"); await page.keyboard.insertText(markdown);
    await expect.poll(async () => (await about()).markdown).toBe(markdown);
    await expect(page.getByTestId("save-status")).toHaveAttribute("data-state", "saved");
    await expect(update).toBeEnabled();
    expect((await about()).changed).toBe(true);
    expect(await (await reader.get("/about")).text()).not.toContain(tag);
    expect(await (await request.get("/api/admin/settings")).text()).not.toContain(tag);
    await page.getByRole("button", { name: "分栏", exact: true }).click();
    await expect(page.locator(".preview-shell strong")).toHaveText([tag, "人类如何自处？"]);
    await expect(body.getByText("人类如何自处？", { exact: true })).toHaveCSS("font-weight", "600");
    await expect(page.locator(".preview-shell .article-meta")).toHaveCount(0);
    await page.getByRole("button", { name: "编辑", exact: true }).click();
    await page.goto("/admin/settings/site#about");
    await expect(page).toHaveURL(/\/admin\/posts\/about$/);
    await expect(body).toContainText(tag);
    await page.getByRole("button", { name: "专注写作", exact: true }).click();
    await expect(page.locator(".lk-list")).toBeHidden();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "预览", exact: true }).click();
    await expect(page.locator(".preview-shell .page-heading")).toHaveText("关于");
    await update.click();
    await expect(page.getByRole("button", { name: "已发布", exact: true })).toBeDisabled();
    const published = await (await reader.get("/about")).text();
    expect(published).toContain(`<p><strong>${tag}</strong>:关于我</p>`);
    expect(published).toContain("<p>单换行第二段</p>");
    expect(published).toContain("这种情况下，<strong>人类如何自处？</strong>在 AI 那里寻找答案。");
    for (const path of ["/", "/archive", "/rss.xml"]) expect(await (await reader.get(path)).text()).not.toContain(tag);
    expect(await posts()).toEqual(ids);
    await page.getByRole("button", { name: "编辑", exact: true }).click();
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 720 });
      await expect(body).toContainText(tag);
      await expect(publicLink).toBeVisible();
      await expect(publicLink.locator("span")).toBeHidden();
      await expect(publicLink).toHaveCSS("width", "44px");
      expect(await bar.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    }
    await page.getByRole("link", { name: "返回文章列表", exact: true }).click();
    await expect(entry).toBeVisible();
  } finally {
    const current = await about();
    if (current.markdown !== original.markdown || current.changed) {
      const reset = await request.put("/api/admin/about", { headers: sameOrigin, data: { expectedVersion: current.version, markdown: original.markdown } });
      expect(reset.ok()).toBe(true);
      const saved = await reset.json();
      if (saved.changed && !original.changed) expect((await request.post("/api/admin/about", { headers: sameOrigin, data: { expectedVersion: saved.version } })).ok()).toBe(true);
    }
  }
});

test("写作日历、段落操作和未发布改动筛选", async ({ page, context }) => {
  await session(context);
  const faults: string[] = [];
  page.on("pageerror", e => faults.push(e.message));
  const suffix = randomUUID().slice(0, 8);
  const article = await publishArticle(context.request, await createArticle(context.request, { title: `段落测试 ${suffix}`, slug: `writing-${suffix}`, markdown: "第一段\n\n第二段" }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/admin/data");
  const totals = page.locator(".lk-totals");
  await expect(totals.getByRole("link")).toHaveCount(3);
  await expect(totals.locator(":scope > div")).toContainText("累计字数");
  for (const link of await totals.getByRole("link").all()) {
    const figure = link.locator("strong");
    const color = await figure.evaluate(node => getComputedStyle(node).color);
    const bounds = await figure.boundingBox();
    await link.hover();
    await expect(link.locator(".icon")).toHaveCSS("opacity", "1");
    await expect(link).toHaveCSS("text-decoration-line", "none");
    await expect(figure).toHaveCSS("color", color);
    expect(await figure.boundingBox()).toEqual(bounds);
  }
  await expect(page.locator(".lk-calendar button")).toHaveCount(365);
  await expect(page.locator(".lk-calendar button").last()).not.toHaveAttribute("data-level", "0");
  await page.getByRole("button", { name: "收起侧栏" }).click();
  await expect(page.locator(".lk-side")).toHaveAttribute("data-compact");
  await page.getByRole("button", { name: "展开侧栏" }).click();
  await page.goto(`/admin/posts/${article.id}`);
  await expect(page.getByRole("button", { name: "编辑", exact: true })).toHaveAttribute("aria-pressed", "true");
  const list = page.getByRole("navigation", { name: "文章列表" });
  await expect(list).toBeVisible();
  const lines = page.locator(".cm-line");
  await lines.filter({ hasText: "第二段" }).hover();
  await page.getByRole("button", { name: "段落操作" }).click();
  await page.getByRole("button", { name: /^上移段落/ }).click();
  await expect(lines.first()).toHaveText("第二段");
  await page.keyboard.press("ControlOrMeta+s");
  const saved = async () => (await (await context.request.get(`/api/admin/posts/${article.id}`)).json()).draft.markdown;
  await expect.poll(saved).toBe("第二段\n\n第一段");
  await list.getByRole("button", { name: /^已发布/ }).click();
  await expect(list.getByRole("link", { name: new RegExp(suffix) })).toContainText("有未发布改动");
  await list.getByRole("button", { name: /^有未发布改动/ }).click();
  await expect(page).toHaveURL(/status=changed/);
  await expect(list.getByRole("link", { name: new RegExp(suffix) })).toBeVisible();
  await lines.first().hover();
  await page.getByRole("button", { name: "在下方插入" }).click();
  await page.getByRole("button", { name: /^待办事项/ }).click();
  await expect(page.locator(".cm-content")).toContainText("- [ ]");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator(".cm-content")).not.toContainText("- [ ]");
  await lines.first().hover();
  await page.getByRole("button", { name: "段落操作" }).dragTo(lines.filter({ hasText: "第一段" }));
  await expect(lines.first()).toHaveText("第一段");
  await lines.first().click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("中间段");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.insertText("换一行");
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(saved).toBe("第一段\n中间段  \n换一行\n\n第二段");
  await page.getByRole("button", { name: "专注写作", exact: true }).click();
  await expect(list).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(list).toBeVisible();
  await page.screenshot({ path: artifact("writing-canvas.png") });
  await page.goto("/admin/settings/account");
  await expect(page.getByRole("button", { name: "退出登录", exact: true })).toBeVisible();
  await expect(page.locator(".lk-settings-nav")).toHaveCount(0);
  for (const path of ["data", "categories", "tags", "posts"]) {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto(`/admin/${path}`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  }
  expect(faults).toEqual([]);
});
