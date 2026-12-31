import { expect, test, type Locator } from "@playwright/test";
import { randomUUID, createHash } from "node:crypto";
import sharp from "sharp";
import { createArticle, origin, session, uploadImage } from "./support";
import { artifact } from "../support/scratch";
import { auditFocus } from "./control-audit";

// Check actual layout, not just the presence of the Markdown attributes.
async function expectPlacement(figure: Locator, percent: number, align: "left" | "center" | "right") {
  await expect(figure).toBeVisible();
  await expect.poll(() => figure.evaluate((element, { percent, align }) => {
    const parent = element.parentElement!.getBoundingClientRect(), box = element.getBoundingClientRect();
    const target = parent.width * percent / 100;
    const offset = (parent.width - target) * (align === "left" ? 0 : align === "right" ? 1 : 0.5);
    return Math.max(Math.abs(box.width - target), Math.abs(box.left - parent.left - offset),
      Math.abs(element.querySelector("img")!.getBoundingClientRect().width - target));
  }, { percent, align })).toBeLessThan(1);
}

test("旧图保留原排版，窄屏可改百分比、恢复默认和重新编辑", async ({ page, context }) => {
  await session(context);
  const id = randomUUID().slice(0, 8);
  const media = await uploadImage(context.request, `旧图-${id}.png`, await sharp({ create: { width: 600, height: 900, channels: 3, background: "#6a8879" } }).png().toBuffer());
  const src = `/media/${media.id}`;
  const markdown = `::image{src="${src}" layout="portrait" alt="旧照片" caption="旧图注"}`;
  const article = await createArticle(context.request, { title: "旧文排版", slug: `legacy-image-${id}`, markdown });
  const saved = async () => (await (await context.request.get(`/api/admin/posts/${article.id}`)).json()).draft.markdown;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/admin/posts/${article.id}`);
  await page.getByRole("button", { name: "预览", exact: true }).click();
  await expect(page.locator(".preview-shell .figure.portrait")).toHaveCSS("width", "420px");
  await page.getByRole("button", { name: "编辑", exact: true }).click();
  await page.setViewportSize({ width: 320, height: 800 });
  const thumb = page.locator(".cm-image-thumb"), pop = page.getByRole("dialog", { name: "图片的排版和说明" });
  await thumb.click();
  await expect(pop).toContainText("沿用旧版竖图");
  expect(await pop.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await pop.getByRole("textbox", { name: "图注" }).fill("新图注");
  await page.keyboard.press("Enter");
  await expect.poll(saved).toContain('layout="portrait" alt="旧照片" caption="新图注"');
  await thumb.click();
  await pop.getByRole("button", { name: "50%", exact: true }).click();
  await pop.getByRole("button", { name: "居左", exact: true }).click();
  const field = pop.getByRole("spinbutton", { name: "图片宽度百分比" });
  await field.fill("101");
  await expect(pop.getByRole("alert")).toContainText("1 到 100");
  await page.keyboard.press("Escape");
  await expect.poll(saved).toContain('align="left" width="50%"');
  await page.reload();
  await thumb.click();
  await expect(field).toHaveValue("50");
  await expect(pop.getByRole("button", { name: "居左" })).toHaveAttribute("aria-pressed", "true");
  await pop.getByRole("button", { name: "恢复默认" }).click();
  await page.keyboard.press("Escape");
  await expect.poll(saved).toBe(`![旧照片](${src} "新图注")`);
});

test("真实媒体上传、文章图组、小记排序、公开权限与安全回收", async ({ page, context, browser }) => {
  test.setTimeout(120000);
  const faults: string[] = []; page.on("pageerror", error => faults.push(error.message));
  await session(context);
  const suffix = randomUUID().slice(0, 8);
  const horizontal = await sharp({ create: { width: 1200, height: 800, channels: 3, background: { r: 92, g: 132, b: 98 } } }).png().toBuffer();
  const portrait = await sharp({ create: { width: 600, height: 1000, channels: 3, background: { r: 142, g: 92, b: 81 } } }).jpeg().toBuffer();
  const anonymous = await browser.newContext();
  try {
    await page.goto("/admin/media");
    const firstUpload = page.waitForResponse(response => response.url().endsWith("/api/admin/media") && response.request().method() === "POST");
    await page.getByLabel("上传图片", { exact: true }).setInputFiles({ name: `横图-${suffix}.png`, mimeType: "image/png", buffer: horizontal });
    const uploaded = await firstUpload; expect(uploaded.status()).toBe(201); const wide = await uploaded.json();
    await expect(page.locator(".lk-media-grid")).toContainText(`横图-${suffix}.png`);
    expect((await anonymous.request.get(`${origin}/media/${wide.id}`)).status()).toBe(404);
    expect((await anonymous.request.get(`${origin}/media/${wide.id}?variant=thumb`)).status()).toBe(404);
    expect((await anonymous.request.head(`${origin}/media/${wide.id}`)).status()).toBe(404);
    const original = await context.request.get(`/media/${wide.id}`);
    expect(original.status()).toBe(200); expect(original.headers()["cache-control"]).toContain("no-store");
    expect(createHash("sha256").update(await original.body()).digest("hex")).toBe(createHash("sha256").update(horizontal).digest("hex"));
    const thumb = await sharp(await (await context.request.get(`/media/${wide.id}?variant=thumb`)).body()).metadata();
    expect(thumb.width).toBe(320); expect(thumb.height).toBe(320);
    const secondUpload = page.waitForResponse(response => response.url().endsWith("/api/admin/media") && response.request().method() === "POST");
    await page.getByLabel("上传图片", { exact: true }).setInputFiles({ name: `竖图-${suffix}.jpg`, mimeType: "image/jpeg", buffer: portrait });
    const second = await secondUpload; expect(second.status()).toBe(201); const tall = await second.json();
    await page.getByLabel("上传图片", { exact: true }).setInputFiles({ name: "不是图片.jpg", mimeType: "image/jpeg", buffer: Buffer.from("<svg onload='alert(1)'></svg>") });
    await expect(page.locator(".lk-media-error")).toContainText("真实 JPEG");

    let post = await (await context.request.post("/api/admin/posts", { headers: { Origin: origin }, data: {} })).json();
    post = await (await context.request.put(`/api/admin/posts/${post.id}/draft`, { headers: { Origin: origin }, data: { expectedVersion: post.version, draft: { title: "真实图片排版验证", slug: `photo-${suffix}`, markdown: `普通图片：\n\n![横图描述](/media/${wide.id} "普通图注")`, categoryId: null, tagIds: [], pinned: false, publishedAt: null } } })).json();
    await page.goto(`/admin/posts/${post.id}`);
    await page.getByRole("button", { name: "分栏", exact: true }).click();
    // "/图片" at the start of a line opens the insert popover at the caret: recent images, a search.
    const editor = page.locator(".cm-content");
    await editor.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.press("Enter"); await page.keyboard.press("Enter");
    await page.keyboard.type("/tp");
    await expect(page.locator(".cm-slash-menu .cm-slash-option")).toHaveText(["图片插入"]);
    await page.keyboard.press("Enter");
    const insert = page.getByRole("dialog", { name: "插入图片" });
    await insert.getByRole("searchbox", { name: "搜索图片" }).fill(`竖图-${suffix}`);
    await insert.getByRole("button", { name: `插入 竖图-${suffix}.jpg` }).click();
    await expect(insert).toHaveCount(0);
    await expect(editor).not.toContainText("/tp");
    // The line ends in a thumbnail; it opens the layout, description and caption, which rewrite the line.
    const thumbs = page.locator(".cm-image-thumb");
    await expect(thumbs).toHaveCount(2);
    await thumbs.nth(1).click();
    const imagePop = page.getByRole("dialog", { name: "图片的排版和说明" });
    await auditFocus(page, "图片的排版和说明", imagePop);
    const widthField = imagePop.getByRole("spinbutton", { name: "图片宽度百分比" });
    await expect(widthField).toHaveValue("100");
    await expect(imagePop.getByRole("button", { name: "居中" })).toHaveAttribute("aria-pressed", "true");
    await imagePop.getByRole("button", { name: "50%", exact: true }).click();
    await expectPlacement(page.locator(".preview-shell .figure.align-center"), 50, "center");
    const beforeAlign = (await imagePop.boundingBox())!;
    await imagePop.getByRole("button", { name: "居左" }).click();
    await expectPlacement(page.locator(".preview-shell .figure.align-left"), 50, "left");
    // Rewriting the image line replaces its thumbnail; the open card must stay anchored to it.
    await expect.poll(async () => { const box = (await imagePop.boundingBox())!; return Math.max(Math.abs(box.x - beforeAlign.x), Math.abs(box.y - beforeAlign.y)); }).toBeLessThanOrEqual(2);
    await imagePop.getByRole("button", { name: "居右" }).click();
    await widthField.fill("63");
    await widthField.press("Enter");
    await expectPlacement(page.locator(".preview-shell .figure.align-right"), 63, "right");
    await imagePop.getByRole("textbox", { name: "描述" }).fill("竖图的完整比例");
    await imagePop.getByRole("textbox", { name: "图注" }).fill("只属于当前文章的图注");
    await page.keyboard.press("Enter");
    await expect(imagePop).toHaveCount(0);
    // Inserting and changing an image are edits like any other; autosave stores them.
    await expect.poll(async () => (await (await context.request.get(`/api/admin/posts/${post.id}`)).json()).draft.markdown, { timeout: 10000 })
      .toContain(`::image{src="/media/${tall.id}" align="right" width="63%" alt="竖图的完整比例" caption="只属于当前文章的图注" source=""}`);
    await expect(page.getByTestId("save-status")).toContainText("已保存到 SQLite");
    const saved = await (await context.request.get(`/api/admin/posts/${post.id}`)).json();
    await expect(page.locator(".preview-shell .figure.align-right img")).toHaveAttribute("height", "1000");
    // Undo takes the popover's change back as one step.
    await editor.click(); await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(async () => (await (await context.request.get(`/api/admin/posts/${post.id}`)).json()).draft.markdown, { timeout: 10000 }).not.toContain("只属于当前文章的图注");
    await page.keyboard.press("ControlOrMeta+Shift+Z");
    await expect.poll(async () => (await (await context.request.get(`/api/admin/posts/${post.id}`)).json()).draft.markdown, { timeout: 10000 }).toContain("只属于当前文章的图注");
    // Ctrl/⌘-click collects several into a gallery, numbered in order.
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.press("Enter"); await page.keyboard.press("Enter");
    await page.keyboard.type("/");
    await expect(page.locator(".cm-slash-menu")).toBeVisible();
    await page.keyboard.type("图片");
    await expect(page.locator(".cm-slash-menu .cm-slash-option")).toHaveCount(1);
    await page.keyboard.press("Enter");
    await insert.getByRole("searchbox", { name: "搜索图片" }).fill(suffix);
    await insert.getByRole("button", { name: `插入 横图-${suffix}.png` }).click({ modifiers: ["ControlOrMeta"] });
    await insert.getByRole("button", { name: `插入 竖图-${suffix}.jpg` }).click({ modifiers: ["ControlOrMeta"] });
    await expect(insert.getByRole("button", { name: `插入 横图-${suffix}.png` }).locator(".lk-insert-order")).toHaveText("1");
    await expect(insert.getByRole("button", { name: `插入 竖图-${suffix}.jpg` }).locator(".lk-insert-order")).toHaveText("2");
    await insert.getByRole("button", { name: "插入图组（2 张）" }).click();
    await expect.poll(async () => (await (await context.request.get(`/api/admin/posts/${post.id}`)).json()).draft.markdown, { timeout: 10000 }).toContain('columns="2"');
    // In a gallery the popover sets the columns instead of a layout.
    await thumbs.last().click();
    await expect(imagePop.getByRole("group", { name: "图片对齐" })).toHaveCount(0);
    await expect(widthField).toHaveCount(0);
    await imagePop.getByRole("button", { name: "三列", exact: true }).click();
    await page.keyboard.press("Escape");
    await expect.poll(async () => (await (await context.request.get(`/api/admin/posts/${post.id}`)).json()).draft.markdown, { timeout: 10000 }).toContain('columns="3"');
    await expect(page.getByTestId("save-status")).toContainText("已保存到 SQLite");
    await expect(page.locator(".preview-shell .image-grid img")).toHaveCount(2);
    await page.getByRole("button", { name: "发布", exact: true }).click();
    await expect(page.locator(".lk-toast")).toContainText("已发布");
    const published = await (await context.request.get(`/api/admin/posts/${post.id}`)).json();
    const publicOriginal = await anonymous.request.get(`${origin}/media/${wide.id}`);
    expect(publicOriginal.status()).toBe(200); expect(publicOriginal.headers()["cache-control"]).toBe("private, max-age=31536000, immutable");
    expect((await anonymous.request.get(`${origin}/media/${tall.id}?variant=thumb`)).status()).toBe(200);
    const reader = await anonymous.newPage();
    for (const width of [1280, 390, 320]) {
      await reader.setViewportSize({ width, height: 900 }); await reader.goto(`${origin}/posts/${post.draft.slug}`);
      await expect(reader.locator(".figure.align-right img")).toBeVisible();
      await expect.poll(() => reader.locator(".figure.align-right img").evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0);
      expect(await reader.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
      await expectPlacement(reader.locator(".figure.align-right"), 63, "right");
      const picture = (await reader.locator(".figure.align-right img").boundingBox())!;
      expect((picture.width - 2) / (picture.height - 2)).toBeCloseTo(600 / 1000, 2);
      await reader.screenshot({ path: artifact(`media-reading-${width}.png`), fullPage: true });
    }
    // The viewer fills the window and centres the original image, at desktop and phone widths.
    const view = reader.locator(".figure.align-right .image-trigger");
    const viewerImage = reader.locator(".image-viewer[open] .image-viewer-stage img");
    for (const width of [1280, 390]) {
      await reader.setViewportSize({ width, height: 900 });
      await view.click(); await expect(reader.getByRole("dialog", { name: "查看完整图片" })).toBeVisible();
      await expect(viewerImage).toHaveAttribute("src", `/media/${tall.id}`);
      await expect(viewerImage).toHaveAttribute("data-loaded", "true");
      // It fills the window between the page's reserved scrollbar strips, and those strips take its
      // colour, so it reads as edge to edge.
      const dialogBox = (await reader.locator(".image-viewer[open]").boundingBox())!;
      const room = await reader.evaluate(() => { const probe = document.createElement("div"); probe.style.cssText = "position:fixed;inset:0"; document.body.append(probe); const box = probe.getBoundingClientRect(); probe.remove(); return { x: box.x, width: box.width }; });
      expect(dialogBox).toMatchObject({ x: room.x, y: 0, width: room.width, height: 900 });
      expect(room.x * 2 + room.width).toBe(width);
      expect(await reader.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)).toBe(await reader.locator(".image-viewer[open]").evaluate(element => getComputedStyle(element).backgroundColor));
      const imageBox = (await viewerImage.boundingBox())!;
      expect(Math.abs(imageBox.x + imageBox.width / 2 - width / 2)).toBeLessThanOrEqual(2);
      expect(imageBox.x).toBeGreaterThanOrEqual(0); expect(imageBox.x + imageBox.width).toBeLessThanOrEqual(width);
      await expect.poll(() => viewerImage.evaluate(element => getComputedStyle(element).opacity)).toBe("1");
      await reader.screenshot({ path: artifact(`image-viewer-${width}.png`) });
      await reader.keyboard.press("Escape"); await expect(view).toBeFocused();
    }
    await reader.setViewportSize({ width: 1280, height: 900 });
    await view.click();
    await reader.getByRole("button", { name: "放大", exact: true }).click();
    await expect(reader.locator(".image-viewer-zoom")).toHaveText("150%");
    await reader.keyboard.press("0"); await expect(reader.locator(".image-viewer-zoom")).toHaveText("适合");
    await expect(reader.getByRole("link", { name: "在新标签页打开原图" })).toHaveAttribute("href", `/media/${tall.id}`);
    await reader.getByRole("button", { name: "关闭", exact: true }).click(); await expect(view).toBeFocused();
    // A gallery opens with its position shown, and the arrows step through it. On a phone the counter and
    // title share the bar with the tools, and the image still fits the window width.
    await reader.setViewportSize({ width: 390, height: 844 });
    await reader.locator(".image-grid .image-trigger").first().click();
    await expect(reader.locator(".image-viewer-count")).toHaveText("1 / 2");
    await expect(viewerImage).toHaveAttribute("data-loaded", "true");
    const phoneImage = (await viewerImage.boundingBox())!;
    expect(phoneImage.x).toBeGreaterThanOrEqual(0); expect(phoneImage.x + phoneImage.width).toBeLessThanOrEqual(390);
    await reader.getByRole("button", { name: "下一张", exact: true }).click();
    await expect(reader.locator(".image-viewer-count")).toHaveText("2 / 2");
    await reader.keyboard.press("ArrowRight"); await expect(reader.locator(".image-viewer-count")).toHaveText("1 / 2");
    await reader.getByRole("button", { name: "关闭", exact: true }).click();
    await expect(reader.locator(".image-grid .image-trigger").first()).toBeFocused();
    // Changes to default media metadata cannot silently change the public revision's caption.
    const update = await context.request.patch(`/api/admin/media/${tall.id}`, { headers: { Origin: origin }, data: { expectedVersion: tall.version, values: { alt: "新默认描述", caption: "新默认图注", source: "" } } }); expect(update.status()).toBe(200);
    await reader.reload(); await expect(reader.locator(".figure.align-right figcaption")).toHaveText("只属于当前文章的图注");
    const withdrawn = await context.request.post(`/api/admin/posts/${post.id}/unpublish`, { headers: { Origin: origin }, data: { expectedVersion: published.version } }); expect(withdrawn.status()).toBe(200);
    expect((await anonymous.request.get(`${origin}/media/${wide.id}`)).status()).toBe(404);
    const blockedRecycle = await context.request.delete(`/api/admin/media/${wide.id}`, { headers: { Origin: origin }, data: { expectedVersion: wide.version } }); expect(blockedRecycle.status()).toBe(409);
    const restored = await context.request.post(`/api/admin/posts/${post.id}/restore`, { headers: { Origin: origin }, data: { expectedVersion: (await withdrawn.json()).version, revisionId: saved.draft.id } }); expect(restored.status()).toBe(200);
    expect((await anonymous.request.get(`${origin}/media/${wide.id}`)).status()).toBe(404);

    // A moment: choose two images from the library, drag the second before the first, give it a
    // caption of its own, post.
    await page.goto("/admin/moments");
    await page.getByRole("button", { name: "图片", exact: true }).first().click();
    const chooser = page.getByRole("dialog", { name: "添加图片" });
    await auditFocus(page, "添加图片", chooser);
    await chooser.getByRole("searchbox", { name: "搜索图片" }).fill(suffix);
    await chooser.getByRole("button", { name: `插入 横图-${suffix}.png` }).click({ modifiers: ["ControlOrMeta"] });
    await chooser.getByRole("button", { name: `插入 竖图-${suffix}.jpg（新默认描述）` }).click({ modifiers: ["ControlOrMeta"] });
    await chooser.getByRole("button", { name: "添加 2 张" }).click();
    const strip = page.locator(".lk-composer").first().locator(".lk-strip-thumb");
    await expect(strip).toHaveCount(2);
    const firstBox = (await strip.nth(0).boundingBox())!, secondBox = (await strip.nth(1).boundingBox())!;
    await page.mouse.move(secondBox.x + secondBox.width / 2, secondBox.y + secondBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(firstBox.x + 10, firstBox.y + firstBox.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect(strip.nth(0).locator("img")).toHaveAttribute("src", new RegExp(tall.id));
    // The drag library swallows the click that ends a drag; the next one opens the popover.
    const caption = page.getByRole("textbox", { name: "第1张图注", exact: true });
    await expect(async () => { if (!await caption.isVisible()) await strip.nth(0).click(); await expect(caption).toBeVisible({ timeout: 1000 }); }).toPass({ timeout: 10000 });
    await auditFocus(page, "小记图片说明", page.locator(".lk-strip-pop"));
    await caption.fill("小记独立图注");
    await caption.press("Enter");
    await page.getByRole("textbox", { name: "小记文字", exact: true }).first().fill(`两张图的小记 ${suffix}`);
    await page.getByRole("button", { name: "发出", exact: true }).click();
    await expect(page.locator(".lk-toast")).toContainText("已发出");
    const moment = (await (await context.request.get("/api/admin/moments")).json()).items.find((item: { text: string }) => item.text === `两张图的小记 ${suffix}`);
    expect(moment.images.map((item: { mediaId: string }) => item.mediaId)).toEqual([tall.id, wide.id]);
    expect(moment.images[0].caption).toBe("小记独立图注");
    expect((await anonymous.request.get(`${origin}/media/${wide.id}`)).status()).toBe(200);
    await reader.goto(`${origin}/moments`); await expect(reader.locator(`#moment-${moment.id} .image-grid img`)).toHaveCount(2);
    const galleryButton = reader.locator(`#moment-${moment.id} .image-trigger`).first(); await galleryButton.click();
    await expect(reader.getByRole("dialog", { name: "查看完整图片" })).toBeVisible();
    await reader.keyboard.press("Escape"); await expect(galleryButton).toBeFocused();
    // The media page: a grid; a picture opens the viewer (image + information column), whose address
    // is ?item=<id>. Its uses link to where it is used; one in use cannot be recycled.
    await page.goto("/admin/media");
    await page.getByRole("button", { name: `查看 竖图-${suffix}.jpg`, exact: true }).click();
    const viewer = page.getByRole("dialog", { name: `图片 竖图-${suffix}.jpg` });
    await expect(viewer).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`\\?item=${tall.id}$`));
    await expect(viewer.getByRole("img")).toHaveAttribute("src", `/media/${tall.id}`);
    await expect(viewer.getByRole("region", { name: "引用位置" })).toContainText("两张图的小记");
    await expect(viewer.getByRole("button", { name: "回收（在用）" })).toBeDisabled();
    // The default description saves on Enter (or when leaving the field).
    await auditFocus(page, "看图器", viewer);
    await viewer.getByRole("textbox", { name: "描述" }).fill("竖图的新默认描述");
    await viewer.getByRole("textbox", { name: "描述" }).press("Enter");
    await expect(viewer.locator(".lk-viewer-note").first()).toContainText("已保存");
    expect((await (await context.request.get(`/api/admin/media/${tall.id}`)).json()).item.alt).toBe("竖图的新默认描述");
    // ← → step through the grid (outside the fields, where they move the caret); Esc closes and focus
    // is back on the tile.
    await viewer.getByRole("img").click();
    await page.keyboard.press("ArrowRight");
    await expect(page).not.toHaveURL(new RegExp(`\\?item=${tall.id}$`));
    await page.keyboard.press("ArrowLeft");
    await expect(page).toHaveURL(new RegExp(`\\?item=${tall.id}$`));
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("button", { name: `查看 竖图-${suffix}.jpg`, exact: true })).toBeFocused();
    // The old link form still opens it.
    await page.goto(`/admin/media?item=media:${tall.id}`);
    await expect(page.getByRole("dialog", { name: `图片 竖图-${suffix}.jpg` })).toBeVisible();
    await page.keyboard.press("Escape");

    // Recycle only an unreferenced upload: at once, the toast offers undo.
    const unusedUpload = page.waitForResponse(response => response.url().endsWith("/api/admin/media") && response.request().method() === "POST");
    await page.getByLabel("上传图片", { exact: true }).setInputFiles({ name: `未引用-${suffix}.png`, mimeType: "image/png", buffer: horizontal });
    const unused = await (await unusedUpload).json();
    const unusedTile = page.getByRole("button", { name: `查看 未引用-${suffix}.png`, exact: true });
    // "未被使用" lists exactly the images that can be recycled.
    await page.getByRole("button", { name: /^未被使用/ }).click();
    await expect(unusedTile).toBeVisible();
    await expect(page.getByRole("button", { name: `查看 横图-${suffix}.png`, exact: true })).toHaveCount(0);
    await unusedTile.click();
    const unusedViewer = page.getByRole("dialog", { name: `图片 未引用-${suffix}.png` });
    await expect(unusedViewer.getByRole("region", { name: "引用位置" })).toContainText("没有地方在用");
    await unusedViewer.getByRole("button", { name: "移到回收站", exact: true }).click();
    await expect(page.locator(".lk-toast")).toContainText("已移到回收站");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect((await context.request.get(`/media/${unused.id}`)).status()).toBe(404);
    await page.locator(".lk-toast").getByRole("button", { name: "撤销" }).click();
    await expect(page.locator(".lk-toast")).toContainText("已撤销");
    expect((await context.request.get(`/media/${unused.id}`)).status()).toBe(200);
    // Recycle again, then restore from the shared recycle bin.
    await page.reload();
    await page.getByRole("button", { name: `查看 未引用-${suffix}.png`, exact: true }).click();
    await page.getByRole("dialog", { name: `图片 未引用-${suffix}.png` }).getByRole("button", { name: "移到回收站", exact: true }).click();
    await expect(page.locator(".lk-toast")).toContainText("已移到回收站");
    const thumbUrl = `${origin}/media/${unused.id}?variant=thumb`;
    expect((await anonymous.request.get(thumbUrl)).status()).toBe(404);
    expect((await anonymous.request.head(thumbUrl)).status()).toBe(404);
    expect((await context.request.get(`/media/${unused.id}?variant=w480`)).status()).toBe(404);
    const preview = await context.request.head(thumbUrl);
    expect(preview.status()).toBe(200);
    expect(preview.headers()["cache-control"]).toBe("private, no-store");
    await page.goto("/admin/trash");
    const trashRow = page.locator(".lk-trash-item").filter({ hasText: `未引用-${suffix}.png` });
    const thumbnail = trashRow.locator("img.lk-trash-thumb");
    await trashRow.scrollIntoViewIfNeeded();
    await expect(thumbnail).toHaveJSProperty("naturalWidth", 320);
    await expect(thumbnail).toHaveCSS("width", "40px");
    await expect(thumbnail).toHaveCSS("height", "40px");
    // Simulate a missing thumbnail without touching stored files, then restore from that row.
    await page.route(url => url.href === thumbUrl, route => route.fulfill({ status: 404 }), { times: 1 });
    await page.reload();
    await trashRow.scrollIntoViewIfNeeded();
    await expect(trashRow.getByRole("img", { name: "缩略图不可用" })).toHaveText("图");
    await expect(thumbnail).toHaveCount(0);
    await trashRow.getByRole("button", { name: `恢复《未引用-${suffix}.png》` }).click();
    await expect(page.locator(".lk-toast")).toContainText("已恢复");
    const recovered = await context.request.get(`/media/${unused.id}`);
    expect(recovered.status()).toBe(200);
    expect(createHash("sha256").update(await recovered.body()).digest("hex")).toBe(createHash("sha256").update(horizontal).digest("hex"));
    const noJS = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 800 } });
    try {
      const nativePage = await noJS.newPage(); await nativePage.goto(`${origin}/moments`);
      await expect(nativePage.locator(`#moment-${moment.id} img`)).toHaveCount(2);
      await expect.poll(() => nativePage.locator(`#moment-${moment.id} img`).first().evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    } finally { await noJS.close(); }
    await page.setViewportSize({ width: 320, height: 800 }); await page.goto("/admin/media");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: artifact("media-library-320.png"), fullPage: true });
    expect(faults).toEqual([]);
  } finally { await anonymous.close(); }
});
