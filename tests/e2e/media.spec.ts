import { expect, test } from "@playwright/test";
import { randomUUID, createHash } from "node:crypto";
import path from "node:path";
import sharp from "sharp";
import { openDatabase } from "../../src/server/db";
import { createAuthentication } from "../../src/server/auth";
import { readConfig } from "../../src/server/config";

const origin = "http://127.0.0.1:3100";
test("真实媒体上传、文章图组、小记排序、公开权限与安全回收", async ({ page, context, browser }) => {
  test.setTimeout(120000);
  const faults: string[] = []; page.on("pageerror", error => faults.push(error.message));
  // Use the same real auth library and SQLite account. Other tests exercise the HTTP sign-in
  // limiter; seeding this session through the server API avoids exhausting the shared login bucket.
  const database = openDatabase(process.env.E2E_DATABASE_PATH!);
  try {
    const config = readConfig({ APP_URL: origin, DATABASE_PATH: process.env.E2E_DATABASE_PATH, AUTH_SECRET: process.env.E2E_AUTH_SECRET });
    const response = await createAuthentication(database, config).handler(new Request(`${origin}/api/auth/sign-in/email`, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify({ email: process.env.E2E_ADMIN_EMAIL, password: process.env.E2E_ADMIN_PASSWORD }) }));
    expect(response.status).toBe(200);
    for (const value of response.headers.getSetCookie()) {
      const first = value.split(";")[0], equals = first.indexOf("=");
      await context.addCookies([{ name: first.slice(0, equals), value: first.slice(equals + 1), url: origin, httpOnly: true, sameSite: "Lax" }]);
    }
  } finally { database.sqlite.close(); }
  const suffix = randomUUID().slice(0, 8);
  const horizontal = await sharp({ create: { width: 1200, height: 800, channels: 3, background: { r: 92, g: 132, b: 98 } } }).png().toBuffer();
  const portrait = await sharp({ create: { width: 600, height: 1000, channels: 3, background: { r: 142, g: 92, b: 81 } } }).jpeg().toBuffer();
  const anonymous = await browser.newContext();
  try {
    await page.goto("/admin/media");
    const firstUpload = page.waitForResponse(response => response.url().endsWith("/api/admin/media") && response.request().method() === "POST");
    await page.getByLabel("上传图片", { exact: true }).setInputFiles({ name: `横图-${suffix}.png`, mimeType: "image/png", buffer: horizontal });
    const uploaded = await firstUpload; expect(uploaded.status()).toBe(201); const wide = await uploaded.json();
    await expect(page.locator(".media-library-grid")).toContainText(`横图-${suffix}.png`);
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
    await expect(page.locator(".media-upload [role=alert]")).toContainText("真实 JPEG");

    let post = await (await context.request.post("/api/admin/posts", { headers: { Origin: origin }, data: {} })).json();
    post = await (await context.request.put(`/api/admin/posts/${post.id}/draft`, { headers: { Origin: origin }, data: { expectedVersion: post.version, draft: { title: "真实图片排版验证", slug: `photo-${suffix}`, markdown: `普通图片：\n\n![横图描述](/media/${wide.id} "普通图注")`, categoryId: null, tagIds: [], pinned: false, publishedAt: null } } })).json();
    await page.goto(`/admin/posts/${post.id}/edit`);
    await page.getByRole("button", { name: "插入图片", exact: true }).click();
    await page.getByRole("button", { name: `选择 竖图-${suffix}.jpg`, exact: true }).click();
    await page.getByRole("textbox", { name: "图片描述", exact: true }).fill("竖图的完整比例");
    await page.getByRole("textbox", { name: "图注", exact: true }).fill("只属于当前文章的图注");
    await page.getByRole("combobox", { name: "排版", exact: true }).selectOption("portrait");
    await page.getByRole("button", { name: "插入图片", exact: true }).last().click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // Inserting an image is an edit like any other; autosave stores it.
    await expect.poll(async () => (await (await context.request.get(`/api/admin/posts/${post.id}`)).json()).draft.markdown, { timeout: 10000 }).toContain('layout="portrait"');
    await expect(page.getByTestId("save-status")).toContainText("已保存到 SQLite");
    const saved = await (await context.request.get(`/api/admin/posts/${post.id}`)).json();
    await expect(page.locator(".preview-shell .figure.portrait img")).toHaveAttribute("height", "1000");
    await page.getByRole("button", { name: "插入图片", exact: true }).click();
    // The picker uses the library's cards; each chosen card shows its place in the insertion order.
    await page.getByRole("searchbox", { name: "搜索文件名" }).fill(suffix);
    await page.getByRole("button", { name: `选择 横图-${suffix}.png`, exact: true }).click();
    await page.getByRole("button", { name: `选择 竖图-${suffix}.jpg`, exact: true }).click();
    await expect(page.getByRole("button", { name: `选择 横图-${suffix}.png`, exact: true }).locator(".media-pick-order")).toHaveText("1");
    await expect(page.getByRole("button", { name: `选择 竖图-${suffix}.jpg`, exact: true }).locator(".media-pick-order")).toHaveText("2");
    await expect(page.locator(".media-selection-heading")).toContainText("已选 2 张");
    await page.getByRole("combobox", { name: "图组列数", exact: true }).selectOption("2");
    await page.getByRole("button", { name: "插入图片", exact: true }).last().click();
    await expect.poll(async () => (await (await context.request.get(`/api/admin/posts/${post.id}`)).json()).draft.markdown, { timeout: 10000 }).toContain("columns=");
    await expect(page.getByTestId("save-status")).toContainText("已保存到 SQLite");
    await expect(page.locator(".preview-shell .image-grid img")).toHaveCount(2);
    await page.getByRole("button", { name: "发布", exact: true }).click();
    await page.getByRole("button", { name: "确认发布", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const published = await (await context.request.get(`/api/admin/posts/${post.id}`)).json();
    const publicOriginal = await anonymous.request.get(`${origin}/media/${wide.id}`);
    expect(publicOriginal.status()).toBe(200); expect(publicOriginal.headers()["cache-control"]).toBe("private, max-age=31536000, immutable");
    expect((await anonymous.request.get(`${origin}/media/${tall.id}?variant=thumb`)).status()).toBe(200);
    const reader = await anonymous.newPage();
    for (const width of [1280, 390, 320]) {
      await reader.setViewportSize({ width, height: 900 }); await reader.goto(`${origin}/posts/${post.draft.slug}`);
      await expect(reader.locator(".figure.portrait img")).toBeVisible();
      await expect.poll(() => reader.locator(".figure.portrait img").evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0);
      expect(await reader.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
      expect((await reader.locator(".figure.portrait").boundingBox())!.width).toBeLessThanOrEqual(420);
      await reader.screenshot({ path: path.resolve(".test-data", `media-reading-${width}.png`), fullPage: true });
    }
    // The viewer fills the window and centres the original image, at desktop and phone widths.
    const view = reader.locator(".figure.portrait .image-trigger");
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
      await reader.screenshot({ path: path.resolve(".test-data", `image-viewer-${width}.png`) });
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
    await reader.reload(); await expect(reader.locator(".figure.portrait figcaption")).toHaveText("只属于当前文章的图注");
    const withdrawn = await context.request.post(`/api/admin/posts/${post.id}/unpublish`, { headers: { Origin: origin }, data: { expectedVersion: published.version } }); expect(withdrawn.status()).toBe(200);
    expect((await anonymous.request.get(`${origin}/media/${wide.id}`)).status()).toBe(404);
    const blockedRecycle = await context.request.delete(`/api/admin/media/${wide.id}`, { headers: { Origin: origin }, data: { expectedVersion: wide.version } }); expect(blockedRecycle.status()).toBe(409);
    const restored = await context.request.post(`/api/admin/posts/${post.id}/restore`, { headers: { Origin: origin }, data: { expectedVersion: (await withdrawn.json()).version, revisionId: saved.draft.id } }); expect(restored.status()).toBe(200);
    expect((await anonymous.request.get(`${origin}/media/${wide.id}`)).status()).toBe(404);

    await page.goto("/admin/moments");
    await page.getByRole("button", { name: "写小记", exact: true }).click();
    await page.getByRole("button", { name: "添加图片", exact: true }).click();
    await page.getByRole("button", { name: `选择 横图-${suffix}.png`, exact: true }).click();
    await page.getByRole("button", { name: `选择 竖图-${suffix}.jpg`, exact: true }).click();
    await page.getByRole("button", { name: "插入图片", exact: true }).click();
    await page.getByRole("button", { name: "上移第2张", exact: true }).click();
    await page.getByRole("textbox", { name: "第1张图注", exact: true }).fill("小记独立图注");
    await page.getByRole("button", { name: "保存草稿", exact: true }).click();
    await expect(page.locator(".drawer-footer [role=status]")).toContainText("已保存");
    const moment = (await (await context.request.get("/api/admin/moments")).json()).items.find((item: { images: { mediaId: string }[] }) => item.images[0]?.mediaId === tall.id);
    expect(moment.images.map((item: { mediaId: string }) => item.mediaId)).toEqual([tall.id, wide.id]);
    await page.getByRole("button", { name: "发布小记", exact: true }).click();
    await page.getByRole("button", { name: "确认", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect((await anonymous.request.get(`${origin}/media/${wide.id}`)).status()).toBe(200);
    await reader.goto(`${origin}/moments`); await expect(reader.locator(`#moment-${moment.id} .image-grid img`)).toHaveCount(2);
    const galleryButton = reader.locator(`#moment-${moment.id} .image-trigger`).first(); await galleryButton.click();
    await expect(reader.getByRole("dialog", { name: "查看完整图片" })).toBeVisible();
    await reader.keyboard.press("Escape"); await expect(galleryButton).toBeFocused();
    // Recycle only an unreferenced upload, with the actual confirmation dialog.
    await page.goto("/admin/media");
    const unusedUpload = page.waitForResponse(response => response.url().endsWith("/api/admin/media") && response.request().method() === "POST");
    await page.getByLabel("上传图片", { exact: true }).setInputFiles({ name: `未引用-${suffix}.png`, mimeType: "image/png", buffer: horizontal });
    const unused = await (await unusedUpload).json();
    const unusedCard = page.locator(".media-card").filter({ hasText: `未引用-${suffix}.png` });
    // "未被使用" lists exactly the images that can be recycled; the drawer replaces the details dialog.
    await page.getByRole("button", { name: /^未被使用/ }).click();
    await expect(unusedCard).toBeVisible();
    await expect(page.locator(".media-card").filter({ hasText: `横图-${suffix}.png` })).toHaveCount(0);
    await unusedCard.getByRole("button", { name: `查看 未引用-${suffix}.png`, exact: true }).click();
    const mediaDrawer = page.getByRole("complementary", { name: `未引用-${suffix}.png 详情` });
    await expect(page).toHaveURL(new RegExp(`\\?item=media%3A${unused.id}$`));
    await expect(mediaDrawer.locator("[aria-label=引用位置]")).toContainText("可以回收");
    await mediaDrawer.getByRole("button", { name: "回收图片…", exact: true }).click();
    await page.getByRole("button", { name: "确认", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator(".admin-drawer-panel")).toHaveCount(0);
    expect((await context.request.get(`/media/${unused.id}`)).status()).toBe(404);
    await page.getByRole("button", { name: /^回收站/ }).click();
    await unusedCard.getByRole("button", { name: `查看 未引用-${suffix}.png`, exact: true }).click();
    await mediaDrawer.getByRole("button", { name: "恢复图片…", exact: true }).click();
    await page.getByRole("button", { name: "确认", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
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
    await page.screenshot({ path: path.resolve(".test-data", "media-library-320.png"), fullPage: true });
    expect(faults).toEqual([]);
  } finally { await anonymous.close(); }
});
