import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { origin, owner } from "./support";
import { artifact } from "../support/scratch";

// Saving is automatic: pending input reads "保存中…", then the stored draft must match before "已保存".
async function autosaved(page: Page, context: BrowserContext, id: string, check: (draft: { title: string; markdown: string }) => boolean) {
  await expect.poll(async () => check((await (await context.request.get(`/api/admin/posts/${id}`)).json()).draft), { timeout: 10000 }).toBe(true);
  await expect(page.getByTestId("save-status")).toContainText("已保存到 SQLite");
}

test("浏览器写作、自动保存、预览发布、网络失败与两个窗口冲突", async ({ page, context }) => {
  const faults: string[] = [];
  const signInRequests: string[] = [];
  page.on("pageerror", error => faults.push(error.message));
  page.on("request", outgoing => { if (outgoing.url().includes("/api/auth/")) signInRequests.push(`${outgoing.method()} ${new URL(outgoing.url()).pathname}`); });
  await page.goto("/admin/login");
  await page.getByRole("textbox", { name: "邮箱", exact: true }).fill(owner.email);
  await page.getByLabel("密码", { exact: true }).fill(owner.password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/posts$/, { timeout: 15000 }).catch(error => { throw new Error(`登录未跳转；浏览器发出的认证请求：${JSON.stringify(signInRequests)}\n${error.message}`); });
  // The sidebar has no "new" buttons; a new article starts from the article list's ＋.
  await expect(page.getByRole("complementary", { name: "侧栏" }).getByRole("button", { name: /新文章|小记/ })).toHaveCount(0);
  await page.getByRole("navigation", { name: "文章列表" }).getByRole("button", { name: "新建文章", exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/posts\/[0-9a-f-]{36}$/);
  const id = page.url().split("/").at(-1)!;
  const slug = `browser-${randomUUID().slice(0, 8)}`;
  await page.getByRole("textbox", { name: "文章标题", exact: true }).fill("浏览器真实写作验证");
  // The address follows the title until it is typed.
  await page.getByRole("button", { name: "网址与置顶" }).click();
  await expect(page.getByRole("button", { name: /^文章网址 \/posts\/liu-lan-qi/ })).toBeVisible({ timeout: 15000 });
  await page.getByRole("button", { name: /^文章网址 / }).click();
  await page.getByRole("textbox", { name: "文章网址", exact: true }).fill(slug);
  await page.keyboard.press("Enter");
  await expect(page.locator(".lk-slug-text")).toHaveText(slug);
  await page.keyboard.press("Escape");
  const editor = page.locator(".cm-content");
  await expect(editor).toBeVisible();
  // There is no save button: a pause in typing saves by itself.
  await expect(page.getByRole("button", { name: "保存", exact: true })).toHaveCount(0);
  await editor.fill("中文正文由 SQLite 保存。\n\n## 代码与公式\n\n```ts\nconst readingWidth = 720;\n```\n\n$$\nx^2 + y^2 = z^2\n$$");
  await expect(page.getByTestId("save-status")).toContainText("保存中…");
  await autosaved(page, context, id, draft => draft.markdown.includes("中文正文由 SQLite 保存") && draft.title === "浏览器真实写作验证");
  await page.getByRole("button", { name: "预览", exact: true }).click();
  await expect(page.locator(".preview-shell .prose")).toContainText("中文正文由 SQLite 保存");
  await expect(page.locator(".preview-shell .katex")).toHaveCount(1);
  await expect(page.locator(".preview-shell .code-block")).toHaveCount(1);
  // Publishing happens at once; the toast offers undo; the button then says the article is published.
  await page.getByRole("button", { name: "发布", exact: true }).click();
  await expect(page.locator(".lk-toast")).toContainText("已发布《浏览器真实写作验证》");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "已发布", exact: true })).toBeDisabled();
  expect((await (await context.request.get(`/api/admin/posts/${id}`)).json()).slugMode).toBe("manual");
  const publicResponse = await context.request.get(`/api/posts/${slug}`);
  expect(publicResponse.status()).toBe(200);
  expect((await publicResponse.json()).html).toContain("中文正文由 SQLite 保存");
  const reader = await context.newPage();
  await reader.goto(`/posts/${slug}`);
  await expect(reader.locator(".prose")).toContainText("中文正文由 SQLite 保存");
  await expect(reader.locator(".prose")).not.toContainText("未填写标题");

  // Abort the write, not the data source. The editor must not claim SQLite acknowledged it, and once the
  // connection is back it saves on its own without another edit or click.
  await page.getByRole("button", { name: "编辑", exact: true }).click();
  await page.route(`**/api/admin/posts/${id}/draft`, route => route.abort("failed"));
  await editor.fill("网络故障时保留的当前正文");
  await expect(page.getByTestId("save-status")).toContainText("离线，恢复后自动保存");
  await expect(page.getByRole("button", { name: "立即重试", exact: true })).toBeVisible();
  await expect(editor).toContainText("网络故障时保留的当前正文");
  expect((await (await context.request.get(`/api/admin/posts/${id}`)).json()).draft.markdown).not.toContain("网络故障时保留");
  await page.unroute(`**/api/admin/posts/${id}/draft`);
  await expect(page.getByTestId("save-status")).toContainText("已保存到 SQLite", { timeout: 20000 });
  expect((await (await context.request.get(`/api/admin/posts/${id}`)).json()).draft.markdown).toContain("网络故障时保留");
  await expect(page.locator(".editor-error")).toHaveCount(0);

  const second = await context.newPage();
  await second.goto(page.url());
  const secondEditor = second.locator(".cm-content");
  await expect(secondEditor).toContainText("网络故障时保留的当前正文");
  await editor.fill("窗口 A 的较新版本");
  await autosaved(page, context, id, draft => draft.markdown.trim() === "窗口 A 的较新版本");
  // Window B's autosave is refused rather than overwriting A, and B keeps its text locally.
  await secondEditor.fill("窗口 B 过期请求保留在本地");
  await expect(second.getByTestId("save-status")).toContainText("版本冲突");
  await expect(secondEditor).toContainText("窗口 B 过期请求保留在本地");
  // The editor's contenteditable input may carry a trailing line break; assert the guarantee, not byte equality.
  const serverMarkdown: string = (await (await context.request.get(`/api/admin/posts/${id}`)).json()).draft.markdown;
  expect(serverMarkdown.trim()).toBe("窗口 A 的较新版本");
  expect(serverMarkdown).not.toContain("窗口 B");
  expect((await (await context.request.get(`/api/posts/${slug}`)).json()).html).toContain("中文正文由 SQLite 保存");
  second.on("dialog", dialog => dialog.accept());
  await second.close();
  expect(faults).toEqual([]);
  await reader.close();
});

test("中文输入合成不制造中间版本", async ({ page, context }) => {
  await context.request.post("/api/auth/sign-in/email", { headers: { Origin: origin }, data: { email: owner.email, password: owner.password } });
  const article = await (await context.request.post("/api/admin/posts", { headers: { Origin: origin }, data: {} })).json();
  await page.goto(`/admin/posts/${article.id}`);
  await page.getByRole("button", { name: "分栏", exact: true }).click();
  const title = page.getByRole("textbox", { name: "文章标题", exact: true });
  await title.dispatchEvent("compositionstart");
  await title.fill("输入合成中的中文标题");

  // Condition-based browser waits keep the assertion observable without replacing persistence.
  const compositionStarted = await page.evaluate(() => performance.now());
  await page.waitForFunction(started => performance.now() - started > 1400, compositionStarted);
  const held = await context.request.get(`/api/admin/posts/${article.id}`);
  expect((await held.json()).version).toBe(article.version);
  await title.dispatchEvent("compositionend");
  await autosaved(page, context, article.id, draft => draft.title === "输入合成中的中文标题");
});

test("选区工具条、/ 菜单、撤销重做、查找替换和专注模式使用真实草稿", async ({ page, context }) => {
  const faults: string[] = [];
  page.on("pageerror", error => faults.push(error.message));
  expect((await context.request.post("/api/auth/sign-in/email", { headers: { Origin: origin }, data: { email: owner.email, password: owner.password } })).status()).toBe(200);
  let article = await (await context.request.post("/api/admin/posts", { headers: { Origin: origin }, data: {} })).json();
  const initialMarkdown = "需要强调的文字";
  article = await (await context.request.put(`/api/admin/posts/${article.id}/draft`, { headers: { Origin: origin }, data: { expectedVersion: article.version, draft: { title: "写作工具验证", slug: `tools-${randomUUID().slice(0, 8)}`, markdown: initialMarkdown, categoryId: null, tagIds: [], pinned: false, publishedAt: null } } })).json();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/admin/posts/${article.id}`);
  await page.getByRole("button", { name: "分栏", exact: true }).click();
  const editor = page.locator(".cm-content");
  await expect(editor).toHaveText(initialMarkdown);
  expect(await editor.evaluate(element => getComputedStyle(element).fontSize)).toBe("15px");
  // There is no fixed toolbar any more.
  await expect(page.getByRole("toolbar", { name: "Markdown 格式工具" })).toHaveCount(0);
  // Ctrl/⌘ S still saves at once, wherever focus is.
  async function savedSource() {
    await page.keyboard.press("ControlOrMeta+s");
    await expect(page.getByTestId("save-status")).toContainText("已保存到 SQLite");
    return (await (await context.request.get(`/api/admin/posts/${article.id}`)).json()).draft.markdown as string;
  }
  // Selecting text with the mouse brings up the bar over it.
  const box = (await editor.locator(".cm-line").first().boundingBox())!;
  await page.mouse.move(box.x + 30, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 100, box.y + box.height / 2, { steps: 4 });
  await expect(page.getByRole("toolbar", { name: "文字格式" })).toHaveCount(0);
  await page.mouse.up();
  const bar = page.getByRole("toolbar", { name: "文字格式" });
  await expect(bar).toBeVisible();
  await editor.press("ControlOrMeta+a");
  await bar.getByRole("button", { name: "加粗", exact: true }).click();
  expect(await savedSource()).toBe(`**${initialMarkdown}**`);
  await expect(page.locator(".preview-shell strong")).toHaveText(initialMarkdown);
  // The source shows the effect and keeps every character: the marks are only faint.
  await expect(editor).toHaveText(`**${initialMarkdown}**`);
  await editor.press("ControlOrMeta+z");
  expect(await savedSource()).toBe(initialMarkdown);
  await editor.press("ControlOrMeta+Shift+Z");
  expect(await savedSource()).toBe(`**${initialMarkdown}**`);
  await editor.press("ControlOrMeta+z");
  await editor.press("ControlOrMeta+a");
  await editor.press("ControlOrMeta+i");
  expect(await savedSource()).toBe(`*${initialMarkdown}*`);
  await editor.press("ControlOrMeta+z");
  await editor.press("ControlOrMeta+a");
  await editor.press("ControlOrMeta+e");
  expect(await savedSource()).toBe(`\`${initialMarkdown}\``);
  await editor.press("ControlOrMeta+z");
  // Find and replace: from ⋯, or Ctrl/⌘ F in the text.
  await page.getByRole("button", { name: "更多操作" }).click();
  await page.getByRole("menuitem", { name: /^查找替换/ }).click();
  await page.getByRole("textbox", { name: "查找", exact: true }).fill("需要");
  const replacement = page.getByRole("textbox", { name: "替换为", exact: true });
  await replacement.fill("值得");
  // The search panel commits on change or keyup. With fill(), blur before selecting the match.
  await replacement.blur();
  await expect(editor.locator(".cm-searchMatch")).toHaveText("需要");
  await page.getByRole("button", { name: "下一个", exact: true }).click();
  await expect(editor.locator(".cm-searchMatch-selected")).toHaveText("需要");
  await page.getByRole("button", { name: "替换", exact: true }).click();
  await expect(editor).toHaveText("值得强调的文字");
  await page.getByRole("button", { name: "关闭查找", exact: true }).click();
  expect(await savedSource()).toBe("值得强调的文字");
  // "/" at the start of a line: a menu of blocks, narrowed by typing (pinyin initials work); Enter
  // puts it in, the "/word" goes away. Each is one step of undo. Typed with a Chinese input method,
  // the slash key gives "、", which opens it too.
  await editor.click();
  await page.keyboard.press("ControlOrMeta+End");
  // Enter after a quote or list item continues it; select that and type over it for the next one.
  async function freshLine() { await page.keyboard.press("End"); await page.keyboard.press("Enter"); await page.keyboard.press("Shift+Home"); }
  for (const [typed, expected] of [["/xbt", "## "], ["、yy", "> "], ["/lb", "- "], ["/有序", "1. "]] as const) {
    await freshLine();
    await page.keyboard.type(typed);
    await expect(page.locator(".cm-slash-menu")).toBeVisible();
    await page.keyboard.press("Enter");
    await page.keyboard.type("内容");
    expect((await savedSource()).split("\n").at(-1)).toBe(`${expected}内容`);
  }
  await freshLine();
  await page.keyboard.type("/dmk");
  await expect(page.locator(".cm-slash-menu")).toBeVisible();
  await page.keyboard.press("Enter");
  expect(await savedSource()).toMatch(/1\. 内容\n\n\`\`\`\n\n\`\`\`\s*$/);
  // One step of undo takes the block back to what was typed.
  await page.keyboard.press("ControlOrMeta+z");
  expect((await savedSource()).trimEnd().split("\n").at(-1)).toBe("/dmk");
  await page.keyboard.press("End"); await page.keyboard.press("Shift+Home");
  await page.keyboard.type("/dmk");
  await expect(page.locator(".cm-slash-menu")).toBeVisible();
  await page.keyboard.press("Enter");
  await page.keyboard.type("const x = 1;");
  expect(await savedSource()).toMatch(/\n\`\`\`\nconst x = 1;\n\`\`\`\s*$/);
  await expect(page.locator(".preview-shell .code-block")).toHaveCount(1);
  // Inside a code block "/" at the start of a line is only a character.
  await page.keyboard.press("Enter");
  await page.keyboard.type("/");
  await page.waitForTimeout(300);
  await expect(page.locator(".cm-slash-menu")).toHaveCount(0);
  await page.keyboard.press("Backspace"); await page.keyboard.press("Backspace");
  await editor.press("ControlOrMeta+a");
  await editor.press("ControlOrMeta+k");
  await editor.pressSequentially("https://example.test");
  expect(await savedSource()).toContain("](https://example.test)");
  // Switching to split keeps the article list beside the editor instead of entering focus mode.
  await expect(page.getByRole("navigation", { name: "文章列表" })).toBeVisible();
  await page.getByRole("button", { name: "编辑", exact: true }).click();
  const beforeFocus = await editor.innerText();
  // Focus mode (⋯ or Ctrl/⌘ \) hides the sidebar and the article list; Esc or the shortcut brings them back.
  await expect(page.getByRole("complementary", { name: "侧栏" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "文章列表" })).toBeVisible();
  await page.getByRole("button", { name: "更多操作" }).click();
  await page.getByRole("menuitem", { name: /^专注写作/ }).click();
  await expect(page.getByRole("complementary", { name: "侧栏" })).toBeHidden();
  await expect(page.getByRole("navigation", { name: "文章列表" })).toBeHidden();
  expect(await editor.innerText()).toBe(beforeFocus);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("complementary", { name: "侧栏" })).toBeVisible();
  await editor.click();
  await page.keyboard.press("ControlOrMeta+\\");
  await expect(page.getByRole("navigation", { name: "文章列表" })).toBeHidden();
  await page.keyboard.press("ControlOrMeta+\\");
  await expect(page.getByRole("navigation", { name: "文章列表" })).toBeVisible();
  // Version history replaces the writing area; Esc goes back.
  await page.getByRole("button", { name: "更多操作" }).click();
  await page.getByRole("menuitem", { name: "版本历史" }).click();
  const history = page.getByRole("region", { name: "版本历史", exact: true });
  await expect(history).toBeVisible();
  await expect(history.getByRole("complementary", { name: "版本列表" }).locator("li").first()).toContainText("当前草稿");
  await expect(page.locator(".cm-content")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.locator(".cm-content")).toBeVisible();
  expect(faults).toEqual([]);
});

test("写作区等高、小屏布局不裁切、不改写正文", async ({ page, context }) => {
  expect((await context.request.post("/api/auth/sign-in/email", { headers: { Origin: origin }, data: { email: owner.email, password: owner.password } })).status()).toBe(200);
  let article = await (await context.request.post("/api/admin/posts", { headers: { Origin: origin }, data: {} })).json();
  const markdown = "留一点空白，再开始写作。\n\n## 清晰的源码\n\nMarkdown 是唯一的正文来源，编辑和预览有各自的节奏。\n\n- 清晰的标题\n- 克制的颜色\n- 可以恢复的草稿\n\n```ts\nconst readingWidth = 720;\n```\n\n$$\n\\bar{x} = \\frac{1}{n}\\sum_{i=1}^{n}x_i\n$$";
  article = await (await context.request.put(`/api/admin/posts/${article.id}/draft`, { headers: { Origin: origin }, data: { expectedVersion: article.version, draft: { title: "把注意力留给文字", slug: `layout-${randomUUID().slice(0, 8)}`, markdown, categoryId: null, tagIds: [], pinned: false, publishedAt: null } } })).json();
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto(`/admin/posts/${article.id}`);
  await page.getByRole("button", { name: "分栏", exact: true }).click();
  await expect(page.locator(".preview-shell .prose")).toContainText("留一点空白");
  const sourceBounds = await page.locator(".source-pane").boundingBox();
  const previewBounds = await page.locator(".preview-pane").boundingBox();
  expect(Math.abs(sourceBounds!.y - previewBounds!.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(sourceBounds!.height - previewBounds!.height)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: artifact("admin-editor-after-1440.png"), fullPage: true });
  for (const [width, height] of [[1024, 900], [390, 844], [320, 700]]) {
    await page.setViewportSize({ width, height });
    await expect(page.locator(".source-pane")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await expect(page.getByRole("textbox", { name: "文章标题", exact: true })).toHaveValue("把注意力留给文字");
    const properties = page.getByRole("group", { name: "文章属性" });
    await expect(properties).toBeVisible();
    const geometry = await properties.evaluate(el => {
      const items = Array.from(el.querySelectorAll("button"), b => b.getBoundingClientRect());
      return { rows: new Set(items.map(b => b.top)).size, overflow: el.scrollWidth - el.clientWidth };
    });
    expect(geometry).toEqual({ rows: 1, overflow: 0 });
    await properties.getByRole("button", { name: "网址与置顶" }).click();
    await expect(page.getByRole("button", { name: `文章网址 /posts/${article.draft.slug}，点击修改` })).toBeVisible();
    const panel = page.getByRole("dialog", { name: "网址与置顶" });
    await expect(panel).toBeInViewport({ ratio: 0.99 });
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    if (width <= 640) {
      await page.getByRole("button", { name: "预览", exact: true }).click();
      await expect(page.locator(".preview-shell .prose")).toContainText("留一点空白");
      await page.getByRole("button", { name: "编辑", exact: true }).click();
    }
    await page.screenshot({ path: artifact(`admin-editor-after-${width}.png`), fullPage: true });
  }
  const unchanged = await (await context.request.get(`/api/admin/posts/${article.id}`)).json();
  expect(unchanged.version).toBe(article.version);
  expect(unchanged.draft.markdown).toBe(markdown);
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto("/admin/posts");
  await expect(page.getByRole("navigation", { name: "文章列表" })).toContainText("把注意力留给文字");
  await page.screenshot({ path: artifact("admin-posts-after.png"), fullPage: true });
});
