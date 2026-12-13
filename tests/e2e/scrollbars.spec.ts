import { expect, test, chromium, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { origin, session } from "./support";

// Headless browsers hide scrollbars, which hides the very jump this guards against: launch one that
// draws them, as a desktop browser does.
const edges = (page: Page, selectors: string[]) => page.evaluate(list => ({
  boxes: list.map(selector => { const box = document.querySelector(selector)!.getBoundingClientRect(); return [Math.round(box.left), Math.round(box.right)]; }),
  scrolls: document.documentElement.scrollHeight > innerHeight
}), selectors);

test("页面切换、打开详情栏和确认框时，内容不因滚动条出现而左右跳动", async () => {
  const browser = await chromium.launch({ channel: process.platform === "win32" ? "msedge" : undefined, ignoreDefaultArgs: ["--hide-scrollbars"] });
  try {
    const context = await browser.newContext({ baseURL: origin, viewport: { width: 1440, height: 700 } });
    await session(context);
    const page = await context.newPage();
    // Enough posts that the archive scrolls while the about page does not.
    for (let index = 0; index < 14; index++) {
      let post = await (await context.request.post("/api/admin/posts", { headers: { Origin: origin }, data: {} })).json();
      post = await (await context.request.put(`/api/admin/posts/${post.id}/draft`, { headers: { Origin: origin }, data: { expectedVersion: post.version, draft: { title: `滚动条验证 ${index}`, slug: `scrollbar-${randomUUID().slice(0, 8)}`, markdown: "正文", categoryId: null, tagIds: [], pinned: false, publishedAt: null } } })).json();
      await context.request.post(`/api/admin/posts/${post.id}/publish`, { headers: { Origin: origin }, data: { expectedVersion: post.version, revisionId: post.draft.id } });
    }
    // This browser draws a scrollbar that takes room; otherwise the test proves nothing.
    await page.goto("/archive");
    expect(await page.evaluate(() => innerWidth - document.documentElement.clientWidth)).toBeGreaterThan(0);

    const reading: Record<string, Awaited<ReturnType<typeof edges>>> = {};
    for (const route of ["/", "/archive", "/moments", "/about"]) { await page.goto(route); reading[route] = await edges(page, [".sheet", ".site-header", ".page-heading"]); }
    expect(Object.values(reading).some(value => value.scrolls)).toBe(true);
    expect(Object.values(reading).some(value => !value.scrolls)).toBe(true);
    expect(new Set(Object.values(reading).map(value => JSON.stringify(value.boxes))).size, JSON.stringify(reading)).toBe(1);
    // The paper stays truly centred.
    const [left, right] = reading["/about"].boxes[0];
    expect(Math.abs(left - (1440 - right))).toBeLessThanOrEqual(1);

    const admin: Record<string, Awaited<ReturnType<typeof edges>>> = {};
    for (const route of ["/admin/account", "/admin/settings", "/admin/taxonomy", "/admin/media", "/admin/trash"]) { await page.goto(route); admin[route] = await edges(page, [".lk-side", ".admin-page-heading, .lk-page-head"]); }
    expect(Object.values(admin).some(value => value.scrolls)).toBe(true);
    expect(Object.values(admin).some(value => !value.scrolls)).toBe(true);
    expect(new Set(Object.values(admin).map(value => JSON.stringify(value.boxes))).size, JSON.stringify(admin)).toBe(1);

    // A detail pane opens beside the list in the page; a confirmation over it locks scrolling without
    // pushing anything aside.
    await page.goto("/admin/maintenance");
    const before = await edges(page, [".lk-side", ".admin-page-heading"]);
    await page.getByRole("button", { name: "关于备份", exact: true }).click();
    await expect(page.locator(".lk-pane")).toBeVisible();
    const withPane = await edges(page, [".lk-side", ".lk-pane"]);
    expect(withPane.boxes[0]).toEqual(before.boxes[0]);
    await page.getByRole("button", { name: "立即备份", exact: true }).click();
    await expect(page.locator(".confirm-dialog")).toBeVisible();
    expect(await page.evaluate(() => document.body.hasAttribute("data-scroll-locked"))).toBe(true);
    expect((await edges(page, [".lk-side", ".lk-pane"])).boxes).toEqual(withPane.boxes);
    await page.keyboard.press("Escape");
  } finally { await browser.close(); }
});
