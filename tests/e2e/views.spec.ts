import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { artifact } from "../support/scratch";
import { createArticle, session, uploadImage } from "./support";

// A long article with what makes the two sides differ in height: images, code, formulas, lists.
async function longArticle(request: Parameters<typeof createArticle>[0], suffix: string) {
  const wide = await uploadImage(request, `views-wide-${suffix}.png`, await sharp({ create: { width: 1200, height: 700, channels: 3, background: { r: 92, g: 132, b: 98 } } }).png().toBuffer());
  const tall = await uploadImage(request, `views-tall-${suffix}.png`, await sharp({ create: { width: 600, height: 1100, channels: 3, background: { r: 142, g: 92, b: 81 } } }).png().toBuffer());
  const sections = Array.from({ length: 8 }, (_, index) => [
    `## 第 ${index + 1} 节`, "",
    `第${index + 1}节的独特段落。写博客最怕的不是没东西写，而是写完以后发现，内容被锁在一个自己不能完全控制的地方。`, "",
    index % 2 ? `![图 ${index + 1}](/media/${wide.id} "图注 ${index + 1}")` : `::image{src="/media/${tall.id}" layout="portrait" alt="竖图 ${index + 1}" caption="" source=""}`, "",
    "- 一个 SQLite 文件\n- 一个上传目录\n- 一条 `docker run`", "",
    "```ts\nconst answer = 42;\nconsole.log(answer);\nexport default answer;\n```", "",
    "$$\n\\bar{x} = \\frac{1}{n}\\sum_{i=1}^{n}x_i\n$$", ""
  ].join("\n")).join("\n");
  return createArticle(request, { title: `三种视图 ${suffix}`, slug: `views-${suffix}`, markdown: `开头一段。\n\n${sections}` });
}

/** Distance from the top of `pane` to the top of `element`. */
const offset = (page: Page, pane: string, element: string, text: string) => page.evaluate(([pane, element, text]) => {
  const box = document.querySelector(pane)!.getBoundingClientRect();
  const target = [...document.querySelectorAll<HTMLElement>(`${pane} ${element}`)].find(node => node.textContent!.includes(text));
  return target ? target.getBoundingClientRect().top - box.top : Number.POSITIVE_INFINITY;
}, [pane, element, text] as const);

/** Scroll `pane` so the element with `text` sits at its top, as if by the wheel. The source only has
 *  the lines near what is showing in the page, so it is searched a screen at a time. */
async function scrollTo(page: Page, pane: string, element: string, text: string) {
  await page.locator(pane).dispatchEvent("wheel");
  await page.evaluate(async ([pane, element, text]) => {
    const scroller = document.querySelector<HTMLElement>(pane)!;
    const frames = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const find = () => [...scroller.querySelectorAll<HTMLElement>(element)].find(node => node.textContent!.includes(text));
    const place = (target: HTMLElement) => { scroller.scrollTop += target.getBoundingClientRect().top - scroller.getBoundingClientRect().top; };
    if (!find()) { scroller.scrollTop = 0; await frames(); }
    for (let step = 0; step < 80; step++) {
      const target = find();
      if (target) { place(target); await frames(); const again = find(); if (again) place(again); return; }
      scroller.scrollTop += scroller.clientHeight * 0.7; await frames();
    }
    throw new Error(`没有找到 ${text}`);
  }, [pane, element, text] as const);
}

test("分栏：两边按段落同步滚动、光标所在段落有标记、双击预览跳回源码、分隔条可拖动", async ({ page, context }) => {
  test.setTimeout(90000);
  const faults: string[] = []; page.on("pageerror", error => faults.push(error.message));
  await session(context);
  const suffix = randomUUID().slice(0, 8);
  const article = await longArticle(context.request, suffix);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/admin/posts/${article.id}`);
  await page.getByRole("button", { name: "分栏", exact: true }).click();
  await expect(page.getByRole("button", { name: "分栏", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".preview-shell .prose h2")).toHaveCount(8);
  // Preview blocks carry their source line.
  await expect(page.locator(".preview-shell .prose > [data-line]").first()).toHaveAttribute("data-line", "1");

  // Scrolling the source brings the same section to the top of the preview, wherever it is.
  for (const section of ["第 3 节", "第 6 节", "第 7 节"]) {
    await scrollTo(page, ".source-pane", ".cm-line", `## ${section}`);
    await expect.poll(() => offset(page, ".preview-scroll", ".prose h2", section), { timeout: 5000 }).toBeLessThanOrEqual(4);
    expect(await offset(page, ".preview-scroll", ".prose h2", section)).toBeGreaterThanOrEqual(-4);
  }
  await page.screenshot({ path: artifact("views-split-synced.png") });
  // At the end of one, the other is at its end too.
  await page.locator(".source-pane").dispatchEvent("wheel");
  await page.locator(".source-pane").evaluate(element => { element.scrollTop = element.scrollHeight; });
  await expect.poll(() => page.locator(".preview-scroll").evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThanOrEqual(2);
  // And the other way: the preview leads while it is the one being scrolled.
  for (const section of ["第 5 节", "第 2 节"]) {
    await scrollTo(page, ".preview-scroll", ".prose h2", section);
    await expect.poll(() => offset(page, ".source-pane", ".cm-line", `## ${section}`), { timeout: 5000 }).toBeLessThanOrEqual(4);
    expect(await offset(page, ".source-pane", ".cm-line", `## ${section}`)).toBeGreaterThanOrEqual(-4);
  }

  // The block the caret is in has a mark beside it in the preview.
  await page.locator(".cm-line", { hasText: "第2节的独特段落" }).click();
  const mark = page.locator(".preview-current");
  await expect(mark).toBeVisible();
  await expect.poll(async () => Math.abs((await mark.boundingBox())!.y - (await page.locator(".preview-shell .prose p", { hasText: "第2节的独特段落" }).boundingBox())!.y)).toBeLessThanOrEqual(2);

  // A double click in the preview puts the caret at the start of that block's line.
  await scrollTo(page, ".preview-scroll", ".prose h2", "第 7 节");
  await page.locator(".preview-shell .prose p", { hasText: "第7节的独特段落" }).dblclick();
  await expect(page.locator(".cm-activeLine")).toContainText("第7节的独特段落");
  await page.keyboard.type("插入");
  await expect(page.locator(".cm-activeLine")).toContainText("插入第7节的独特段落");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator(".cm-activeLine")).not.toContainText("插入");

  // The splitter: drag it, the ratio is kept; a double click puts it back in the middle.
  const splitter = page.getByRole("separator", { name: "编辑和预览的宽度" });
  await expect(splitter).toHaveAttribute("aria-valuenow", "50");
  const before = (await page.locator(".source-pane").boundingBox())!.width;
  const grip = (await splitter.boundingBox())!;
  await page.mouse.move(grip.x + 1, grip.y + 200);
  await page.mouse.down();
  await page.mouse.move(grip.x - 160, grip.y + 200, { steps: 6 });
  await page.mouse.up();
  const after = (await page.locator(".source-pane").boundingBox())!.width;
  expect(before - after).toBeGreaterThan(140);
  const ratio = Number(await splitter.getAttribute("aria-valuenow"));
  expect(ratio).toBeLessThan(42);
  await page.reload();
  await expect(splitter).toHaveAttribute("aria-valuenow", String(ratio));
  await splitter.dblclick();
  await expect(splitter).toHaveAttribute("aria-valuenow", "50");
  await splitter.focus();
  await page.keyboard.press("ArrowRight");
  await expect(splitter).toHaveAttribute("aria-valuenow", "55");
  await page.keyboard.press("Home");
  expect(faults).toEqual([]);
});

test("三种视图：快捷键切换并按设备记住、预览里改标题、双击回到编辑、小标题目录、中文输入和撤销", async ({ page, context }) => {
  test.setTimeout(90000);
  const faults: string[] = []; page.on("pageerror", error => faults.push(error.message));
  await session(context);
  const suffix = randomUUID().slice(0, 8);
  const article = await longArticle(context.request, suffix);
  const saved = async () => (await (await context.request.get(`/api/admin/posts/${article.id}`)).json()).draft as { title: string; markdown: string };
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/admin/posts/${article.id}`);
  const view = (name: string) => page.getByRole("button", { name, exact: true });
  await expect(view("编辑")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("navigation", { name: "文章列表" })).toBeVisible();

  // Ctrl/⌘ Alt 1 / 2 / 3. The choice is kept for this browser, not for the article.
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+Alt+3");
  await expect(view("预览")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".source-pane")).toBeHidden();
  await page.keyboard.press("ControlOrMeta+Alt+1");
  await expect(view("编辑")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".preview-pane")).toBeHidden();
  await page.reload();
  await expect(view("编辑")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("ControlOrMeta+Alt+2");
  await expect(view("分栏")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".preview-shell .prose h2")).toHaveCount(8);
  // The first server-rendered frame already uses the saved view, so refreshing split does not flash edit.
  expect(await (await context.request.get(page.url())).text()).toContain('class="editor-body" data-mode="split"');
  await page.reload();
  await expect(view("分栏")).toHaveAttribute("aria-pressed", "true");

  // Switching views keeps the place: what was at the top stays at the top.
  await scrollTo(page, ".source-pane", ".cm-line", "## 第 6 节");
  await view("预览").click();
  await expect.poll(() => offset(page, ".preview-scroll", ".prose h2", "第 6 节"), { timeout: 5000 }).toBeLessThan(40);
  expect(await offset(page, ".preview-scroll", ".prose h2", "第 6 节")).toBeGreaterThan(-40);

  // The preview view is the public page, with its title and properties editable in place.
  await expect(page.locator(".preview-scroll")).toHaveCSS("background-color", "rgb(245, 245, 245)");
  await page.locator(".preview-scroll").evaluate(element => { element.scrollTop = 0; });
  const title = page.locator(".preview-shell").getByRole("textbox", { name: "文章标题", exact: true });
  await expect(title).toBeVisible();
  await title.fill(`在预览里改的标题 ${suffix}`);
  await expect.poll(async () => (await saved()).title, { timeout: 10000 }).toBe(`在预览里改的标题 ${suffix}`);
  await page.screenshot({ path: artifact("views-preview.png") });
  // A double click there goes to the edit view, caret on that line.
  await page.locator(".preview-shell .prose p", { hasText: "第4节的独特段落" }).dblclick();
  await expect(view("编辑")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".cm-activeLine")).toContainText("第4节的独特段落");

  // In the edit view the text is centred; with room (focus mode here), the headings are listed beside it.
  await page.keyboard.press("ControlOrMeta+\\");
  const outline = page.getByRole("navigation", { name: "小标题" });
  await expect(outline).toBeVisible();
  await expect(outline.getByRole("button")).toHaveCount(8);
  await outline.getByRole("button", { name: "第 8 节" }).click();
  await expect(page.locator(".cm-activeLine")).toContainText("## 第 8 节");
  await expect(outline.getByRole("button", { name: "第 8 节" })).toHaveAttribute("aria-current", "true");
  await page.screenshot({ path: artifact("views-edit-outline.png") });
  await page.keyboard.press("ControlOrMeta+\\");
  await expect(outline).toBeHidden();

  // Chinese typed through an input method: nothing is saved halfway, and the committed text is one
  // step of undo.
  const cdp = await context.newCDPSession(page);
  await scrollTo(page, ".source-pane", ".cm-line", "第3节的独特段落");
  // The line wraps; click its very start.
  await page.locator(".cm-line", { hasText: "第3节的独特段落" }).click({ position: { x: 4, y: 10 } });
  const version = (await (await context.request.get(`/api/admin/posts/${article.id}`)).json()).version;
  await cdp.send("Input.imeSetComposition", { text: "zhong'wen", selectionStart: 9, selectionEnd: 9 });
  await page.waitForTimeout(1400);
  expect((await (await context.request.get(`/api/admin/posts/${article.id}`)).json()).version).toBe(version);
  await cdp.send("Input.insertText", { text: "中文" });
  await expect(page.locator(".cm-activeLine")).toContainText("中文第3节的独特段落");
  await expect.poll(async () => (await saved()).markdown, { timeout: 10000 }).toContain("中文第3节的独特段落");
  expect((await saved()).markdown).not.toContain("zhong");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator(".cm-activeLine")).not.toContainText("中文");
  await expect.poll(async () => (await saved()).markdown, { timeout: 10000 }).not.toContain("中文第3节");

  // Phones have the edit and preview views only.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(view("分栏")).toBeHidden();
  await view("预览").click();
  await expect(page.locator(".preview-shell .prose h2").first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await view("编辑").click();
  expect(faults).toEqual([]);
});
