import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { artifact } from "../support/scratch";
import { origin, sameOrigin, session, uploadImage } from "./support";
import { auditFocus } from "./control-audit";

// The moments page: a box on top of the timeline. Writing posts at once, every change takes
// effect at once and can be undone; what is typed and not posted stays in the browser.
test("小记：输入 + Ctrl Enter 发出、本地暂存、原地编辑、可见性、修改时间、展开成文章、删除与撤销", async ({ page, context, browser }) => {
  test.setTimeout(90000);
  const faults: string[] = []; page.on("pageerror", error => faults.push(error.message));
  await session(context);
  const suffix = randomUUID().slice(0, 8);
  const reader = await browser.newContext();
  const readerPage = await reader.newPage();
  const timeline = async () => (await (await reader.request.get(`${origin}/api/moments?limit=20`)).json()).items as { id: string; text: string; publishedAt: string }[];
  const mine = async (text: string) => (await (await context.request.get("/api/admin/moments?limit=100")).json()).items.find((item: { text: string }) => item.text === text);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/admin/moments");
  const toast = page.locator(".lk-toast");
  const box = page.getByRole("textbox", { name: "小记文字", exact: true }).first();

  // Posting a moment is typing and Ctrl/⌘ Enter. No dialog, no draft state. The box focuses like any
  // field: its 2px border turns blue, with no glow around it.
  await expect(box).toBeFocused();
  await auditFocus(page, "小记输入框", page.locator(".lk-composer").first());
  await expect(box).toBeFocused();
  await expect(page.getByRole("button", { name: "发出", exact: true })).toBeDisabled();
  await page.keyboard.type(`第一条 ${suffix}`);
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(toast).toContainText("已发出");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(box).toHaveValue("");
  const first = await mine(`第一条 ${suffix}`);
  await expect(page.locator(".lk-timeline .lk-moment").first()).toHaveAttribute("id", `moment-${first.id}`);
  expect((await timeline()).some(item => item.id === first.id)).toBe(true);
  // Undo takes it off the timeline (into the recycle bin, so nothing typed is lost).
  await toast.getByRole("button", { name: "撤销" }).click();
  await expect(toast).toContainText("已撤销");
  await expect(page.locator(`#moment-${first.id}`)).toHaveCount(0);
  expect((await timeline()).some(item => item.id === first.id)).toBe(false);

  // What is typed stays in this browser across a reload, until posted.
  await box.fill(`还没发出 ${suffix}`);
  await page.getByRole("checkbox", { name: "仅自己可见" }).first().check();
  await page.reload();
  await expect(box).toHaveValue(`还没发出 ${suffix}`);
  await expect(page.getByRole("checkbox", { name: "仅自己可见" }).first()).toBeChecked();
  await box.press("ControlOrMeta+Enter");
  await expect(toast).toContainText("已发出（仅自己可见）");
  const hidden = await mine(`还没发出 ${suffix}`);
  expect(hidden.visibility).toBe("private");
  await expect(page.locator(`#moment-${hidden.id}`)).toContainText("仅自己可见");
  expect((await timeline()).some(item => item.id === hidden.id)).toBe(false);
  await page.reload();
  await expect(box).toHaveValue("");

  // Limits show only near them.
  await box.fill("字".repeat(4400));
  await expect(page.locator(".lk-composer-limits").first()).toHaveText("");
  await box.fill("字".repeat(4600));
  await expect(page.locator(".lk-composer-limits").first()).toContainText("还能写 400 字");
  await box.fill("字".repeat(5001));
  await expect(page.locator(".lk-composer-limits").first()).toContainText("超出 1 字");
  await expect(page.getByRole("button", { name: "发出", exact: true })).toBeDisabled();
  await box.fill("");

  // A public one, then edit it in place (double click the text). Esc leaves; Ctrl/⌘ Enter saves.
  await box.fill(`公开的一条 ${suffix}\n第二行`);
  await box.press("ControlOrMeta+Enter");
  await expect(toast).toContainText("已发出");
  const open = await mine(`公开的一条 ${suffix}\n第二行`);
  const item = page.locator(`#moment-${open.id}`);
  await item.locator(".lk-moment-body p").dblclick();
  const editor = item.getByRole("textbox", { name: "小记文字", exact: true });
  await expect(editor).toBeFocused();
  await editor.fill("不会保存的修改");
  await editor.press("Escape");
  await expect(item.locator(".lk-moment-body")).toContainText(`公开的一条 ${suffix}`);
  await item.hover();
  await item.getByRole("button", { name: "编辑", exact: true }).click();
  await editor.fill(`改过的一条 ${suffix}`);
  await editor.press("ControlOrMeta+Enter");
  await expect(toast).toContainText("已保存修改");
  await expect(item.locator(".lk-moment-body")).toContainText(`改过的一条 ${suffix}`);
  expect((await timeline()).find(entry => entry.id === open.id)?.text).toBe(`改过的一条 ${suffix}`);
  await toast.getByRole("button", { name: "撤销" }).click();
  await expect(toast).toContainText("已撤销");
  await expect(item.locator(".lk-moment-body")).toContainText(`公开的一条 ${suffix}`);
  expect((await timeline()).find(entry => entry.id === open.id)?.text).toBe(`公开的一条 ${suffix}\n第二行`);

  // ⋯: only for me, and back.
  await item.hover();
  await item.getByRole("button", { name: /的小记的操作$/ }).click();
  await page.getByRole("menuitem", { name: "设为仅自己可见" }).click();
  await expect(toast).toContainText("已设为仅自己可见");
  expect((await timeline()).some(entry => entry.id === open.id)).toBe(false);
  expect((await readerPage.goto(`${origin}/moments/${open.id}`))?.status()).toBe(404);
  await toast.getByRole("button", { name: "撤销" }).click();
  await expect(toast).toContainText("已撤销");
  expect((await readerPage.goto(`${origin}/moments/${open.id}`))?.status()).toBe(200);

  // ⋯: change the time (to note something down later); the timeline reorders.
  await item.hover();
  await item.getByRole("button", { name: /的小记的操作$/ }).click();
  await page.getByRole("menuitem", { name: /^修改时间/ }).click();
  const when = page.getByRole("dialog", { name: "修改时间" });
  await auditFocus(page, "修改时间", when);
  await when.locator("input[type=datetime-local]").fill("2026-01-02T08:30");
  await when.getByRole("button", { name: "改为这个时间" }).click();
  await expect(toast).toContainText("已修改时间");
  await expect(item.locator(".moment-time")).toContainText("2026.01.02 08:30");
  await expect(page.locator(".lk-timeline .lk-moment").last()).toHaveAttribute("id", `moment-${open.id}`);
  expect((await timeline()).find(entry => entry.id === open.id)?.publishedAt).toBe("2026-01-02T00:30:00.000Z");

  // ⋯: expand into an article draft, which opens.
  await item.hover();
  await item.getByRole("button", { name: /的小记的操作$/ }).click();
  await page.getByRole("menuitem", { name: "展开成文章" }).click();
  await expect(page).toHaveURL(/\/admin\/posts\/[0-9a-f-]{36}$/);
  await expect(page.locator(".cm-content")).toContainText(`公开的一条 ${suffix}`);
  await expect(page.locator(".cm-content")).toContainText("第二行");
  await page.goBack();
  await expect(page.locator(`#moment-${open.id}`)).toBeVisible();

  // ⋯: delete goes to the recycle bin, at once; undo brings it back; the bin restores it too.
  await item.hover();
  await item.getByRole("button", { name: /的小记的操作$/ }).click();
  await page.getByRole("menuitem", { name: "删除" }).click();
  await expect(toast).toContainText("已移到回收站");
  await expect(item).toHaveCount(0);
  await toast.getByRole("button", { name: "撤销" }).click();
  await expect(item).toBeVisible();
  await item.hover();
  await item.getByRole("button", { name: /的小记的操作$/ }).click();
  await page.getByRole("menuitem", { name: "删除" }).click();
  await expect(item).toHaveCount(0);
  await page.goto("/admin/trash");
  const bin = page.locator(".lk-trash-item").filter({ hasText: `公开的一条 ${suffix}` });
  await expect(bin).toContainText("小记");
  await bin.getByRole("button", { name: /^恢复/ }).click();
  await expect(toast).toContainText("已恢复小记");
  await toast.getByRole("link", { name: "查看" }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/moments\\?item=${open.id}$`));
  await expect(page.locator(`#moment-${open.id}`)).toBeFocused();

  // Chinese typed through an input method: Enter during composition is not "post".
  const cdp = await context.newCDPSession(page);
  await box.click();
  await cdp.send("Input.imeSetComposition", { text: "zhong", selectionStart: 5, selectionEnd: 5 });
  await box.dispatchEvent("keydown", { key: "Enter", ctrlKey: true, isComposing: true, keyCode: 229 });
  await cdp.send("Input.insertText", { text: "中文" });
  await expect(box).toHaveValue("中文");
  expect(await mine("中文")).toBeUndefined();
  await box.fill("");

  // The information rail: title, counts from the server, and a filter the server pages on.
  const picture = await uploadImage(context.request, `小记配图-${suffix}.png`, await sharp({ create: { width: 400, height: 300, channels: 3, background: { r: 80, g: 120, b: 160 } } }).png().toBuffer());
  const pictured = await (await context.request.post("/api/admin/moments", { headers: sameOrigin, data: { id: randomUUID(), text: `有图的一条 ${suffix}`, images: [{ mediaId: picture.id, alt: "", caption: "", source: "" }] } })).json();
  await page.reload();
  const rail = page.locator(".lk-moments-info");
  const summary = async (filter = "all") => (await (await context.request.get(`/api/admin/moments/summary?filter=${filter}`)).json()) as { total: number; public: number; private: number; month: number; matched: number };
  const all = await summary();
  await expect(page.getByRole("heading", { level: 1, name: "小记" })).toBeVisible();
  const count = page.locator(".lk-page-summary");
  await expect(count).toHaveText(`共 ${all.total} 条`);
  await expect(rail.locator(".lk-moments-stats dd")).toHaveText([String(all.total), String(all.public), String(all.private), String(all.month)]);
  await rail.getByRole("button", { name: "仅自己可见", exact: true }).click();
  await expect(page.locator(`#moment-${hidden.id}`)).toBeVisible();
  await expect(page.locator(".lk-timeline .lk-moment:not([data-private])")).toHaveCount(0);
  await expect(count).toHaveText(`共 ${all.total} 条 · 当前筛选 ${(await summary("private")).matched} 条`);
  await rail.getByRole("button", { name: "有图", exact: true }).click();
  await expect(page.locator(`#moment-${pictured.id}`)).toBeVisible();
  await expect(page.locator(".lk-timeline .lk-moment:not(:has(.moment-single, .image-grid))")).toHaveCount(0);
  await expect(count).toHaveText(`共 ${all.total} 条 · 当前筛选 ${(await summary("images")).matched} 条`);
  await rail.getByRole("button", { name: "全部", exact: true }).click();
  await expect(page.locator(`#moment-${open.id}`)).toBeVisible();
  await expect(count).toHaveText(`共 ${all.total} 条`);

  // Layout: the page is centred on the shared axis. It narrows to the 760px column until a 380px
  // information rail fits beside it; then the rail sits to the right and sticks while scrolling.
  const expectLayout = async () => {
    const width = page.viewportSize()!.width;
    const main = await page.locator(".lk-main").evaluate(element => ({ x: element.getBoundingClientRect().left, width: element.clientWidth }));
    const frame = (await page.locator(".lk-moments").boundingBox())!;
    const gutter = width <= 900 ? 16 : 32;
    const pageLimit = (width >= 1446 ? 1172 : 760) + 2 * gutter;
    expect(Math.abs(frame.x - (main.x + (main.width - Math.min(pageLimit, main.width)) / 2))).toBeLessThanOrEqual(1);
    const contentWidth = frame.width - 2 * gutter;
    const column = (await page.locator(".lk-moments-column").boundingBox())!;
    const info = (await page.locator(".lk-moments-info").boundingBox())!;
    expect(Math.abs(frame.x + gutter - column.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(column.width - Math.min(760, contentWidth))).toBeLessThanOrEqual(1);
    expect((await page.locator(".lk-composer-text").first().boundingBox())!.height).toBeGreaterThanOrEqual(100);
    if (width >= 1446) {
      expect(Math.abs(info.x - (column.x + column.width + 32))).toBeLessThanOrEqual(1);
      expect(Math.abs(info.width - 380)).toBeLessThanOrEqual(1);
      expect(await rail.evaluate(element => getComputedStyle(element).position)).toBe("sticky");
    } else {
      expect(Math.abs(info.x - column.x)).toBeLessThanOrEqual(1);
      expect(info.y + info.height).toBeLessThanOrEqual(column.y + 1);
    }
  };
  await expectLayout();
  await page.screenshot({ path: artifact("moments-1280.png"), fullPage: true });
  await page.setViewportSize({ width: 1920, height: 1080 });
  await expectLayout();
  await page.screenshot({ path: artifact("moments-1920.png"), fullPage: true });
  await expect(page.locator(".lk-rail")).toBeVisible();
  await expectLayout();
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expectLayout();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: artifact(`moments-${width}.png`), fullPage: true });
  }
  expect((await context.request.post("/api/admin/moments", { headers: sameOrigin, data: { id: randomUUID(), text: " " } })).status()).toBe(400);
  expect(faults).toEqual([]);
  await reader.close();
});

// Pictures stay smaller than the text column: a single image is capped at 420 by 360 with both
// limits independent, and a gallery at 400. The admin timeline shows the same sizes as readers see.
test("小记图片尺寸：单图 420×360、图组 400，前台后台一致", async ({ page, context, browser }) => {
  test.setTimeout(60000);
  await session(context);
  const suffix = randomUUID().slice(0, 8);
  const image = (width: number, height: number, background: { r: number; g: number; b: number }) => sharp({ create: { width, height, channels: 3, background } }).png().toBuffer();
  const wide = await uploadImage(context.request, `尺寸横图-${suffix}.png`, await image(1200, 800, { r: 92, g: 132, b: 98 }));
  const tall = await uploadImage(context.request, `尺寸竖图-${suffix}.png`, await image(800, 1200, { r: 142, g: 92, b: 81 }));
  const first = await uploadImage(context.request, `尺寸图一-${suffix}.png`, await image(800, 800, { r: 96, g: 118, b: 148 }));
  const second = await uploadImage(context.request, `尺寸图二-${suffix}.png`, await image(800, 800, { r: 150, g: 124, b: 84 }));
  const post = async (text: string, media: { id: string }[]) => {
    const response = await context.request.post("/api/admin/moments", { headers: sameOrigin, data: { id: randomUUID(), text: `${text} ${suffix}`, images: media.map(({ id }) => ({ mediaId: id, alt: "", caption: "", source: "" })) } });
    expect(response.status()).toBe(201);
    return response.json() as Promise<{ id: string }>;
  };
  const singleWide = await post("横图尺寸", [wide]);
  const singleTall = await post("竖图尺寸", [tall]);
  const pair = await post("两图尺寸", [first, second]);
  const four = await post("四图尺寸", [wide, tall, first, second]);
  const near = (actual: number, expected: number) => expect(Math.abs(actual - expected)).toBeLessThanOrEqual(2);
  const check = async (target: Page) => {
    const wideImage = target.locator(`#moment-${singleWide.id} .moment-single img`);
    const tallImage = target.locator(`#moment-${singleTall.id} .moment-single img`);
    const pairGrid = target.locator(`#moment-${pair.id} .moment-gallery`);
    const fourGrid = target.locator(`#moment-${four.id} .moment-gallery`);
    await expect(wideImage).toBeVisible(); await expect(tallImage).toBeVisible();
    await expect(pairGrid).toBeVisible(); await expect(fourGrid).toBeVisible();
    const wideBox = (await wideImage.boundingBox())!, tallBox = (await tallImage.boundingBox())!;
    near(wideBox.width, 420); near(wideBox.height, 280);
    near(tallBox.width, 240); near(tallBox.height, 360);
    const pairBox = (await pairGrid.boundingBox())!, fourBox = (await fourGrid.boundingBox())!;
    near(pairBox.width, 400);
    near((await pairGrid.locator("img").first().boundingBox())!.width, 194);
    near(fourBox.width, 400 * 2 / 3);
    near((await fourGrid.locator("img").first().boundingBox())!.width, (400 * 2 / 3 - 12) / 2);
  };
  const reader = await browser.newContext();
  try {
    const readerPage = await reader.newPage();
    await readerPage.setViewportSize({ width: 1280, height: 900 });
    await readerPage.goto(`${origin}/moments`);
    await check(readerPage);
    await expect(readerPage.locator(`#moment-${singleWide.id} .moment-single img`)).toHaveAttribute("sizes", "(max-width: 640px) calc(100vw - 64px), 420px");
  } finally { await reader.close(); }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/admin/moments");
  await check(page);
});
