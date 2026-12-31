import { expect, test, chromium } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { origin, session } from "./support";

// Headless browsers hide scrollbars, which hides the very jump this guards against: launch one that
// draws them, as a desktop browser does.
test("滚动条只在内部容器出现，前台页头铺满视口，后台侧栏固定且内容不跳动", async () => {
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
    expect(await page.locator(".reader-scroll").evaluate((element: HTMLElement) => element.offsetWidth - element.clientWidth)).toBeGreaterThan(0);

    const reading: Record<string, { scrolls: boolean; clientWidth: number; boxes: number[][]; headingLeft: number; contentTop: number; windowScroll: number; documentHeight: number }> = {};
    for (const route of ["/", "/archive", "/moments", "/about"]) {
      await page.goto(route);
      reading[route] = await page.evaluate(() => {
        const scroller = document.querySelector<HTMLElement>(".reader-scroll")!;
        const boxes = [".sheet", ".site-header", ".owner-bar"].map(selector => {
          const box = document.querySelector(selector)!.getBoundingClientRect();
          return [Math.round(box.left), Math.round(box.right)];
        });
        const heading = document.querySelector(".page-heading")!.getBoundingClientRect();
        return {
          scrolls: scroller.scrollHeight > scroller.clientHeight,
          clientWidth: scroller.clientWidth,
          boxes,
          headingLeft: Math.round(heading.left),
          contentTop: Math.round(heading.top),
          windowScroll: window.scrollY,
          documentHeight: document.documentElement.scrollHeight
        };
      });
    }
    expect(Object.values(reading).some(value => value.scrolls)).toBe(true);
    expect(Object.values(reading).some(value => !value.scrolls)).toBe(true);
    for (const [route, value] of Object.entries(reading)) {
      // The window never scrolls or reserves a strip; header and owner bar span the viewport.
      expect(value.windowScroll, route).toBe(0);
      expect(value.documentHeight, route).toBeLessThanOrEqual(700);
      for (const [left, right] of value.boxes) { expect(left, route).toBe(0); expect(right, route).toBe(1440); }
      // The scroller always keeps room for its own scrollbar, so the reading column stays put.
      expect(value.clientWidth, route).toBe(reading["/about"].clientWidth);
      expect(value.headingLeft, route).toBe(reading["/about"].headingLeft);
      expect(value.contentTop, route).toBe(reading["/about"].contentTop);
    }
    // Scrolling happens in the reading column, below the fixed header.
    await page.goto("/archive");
    await page.locator(".reader-scroll").evaluate(element => { element.scrollTop = 240; });
    await expect.poll(() => page.locator(".reader-scroll").evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    expect(await page.evaluate(() => {
      const header = document.querySelector(".site-header")!.getBoundingClientRect();
      const owner = document.querySelector(".owner-bar")!.getBoundingClientRect();
      return { y: window.scrollY, ownerTop: owner.top, headerTop: header.top, headerBelowOwner: Math.abs(header.top - owner.bottom) <= 1 };
    })).toEqual({ y: 0, ownerTop: 0, headerTop: 36, headerBelowOwner: true });
    // A client-side page change starts the new page at its top.
    await page.getByRole("navigation", { name: "博客导航" }).getByRole("link", { name: "关于", exact: true }).click();
    await expect(page).toHaveURL(/\/about$/);
    await expect.poll(() => page.locator(".reader-scroll").evaluate(element => element.scrollTop)).toBeLessThanOrEqual(1);

    const admin: Record<string, { scrolls: boolean; clientWidth: number; boxes: number[][]; pageLeft: number; windowScroll: number; documentHeight: number }> = {};
    for (const route of ["/admin/settings#settings-account", "/admin/settings#settings-site", "/admin/tags", "/admin/media", "/admin/trash"]) {
      await page.goto(route);
      admin[route] = await page.evaluate(() => {
        const main = document.getElementById("admin-main")!;
        const boxes = [".lk-rail", ".lk-main"].map(selector => {
          const box = document.querySelector(selector)!.getBoundingClientRect();
          return [Math.round(box.left), Math.round(box.right)];
        });
        return {
          scrolls: main.scrollHeight > main.clientHeight,
          clientWidth: main.clientWidth,
          boxes,
          pageLeft: Math.round(document.querySelector(".lk-page")!.getBoundingClientRect().left),
          windowScroll: window.scrollY,
          documentHeight: document.documentElement.scrollHeight
        };
      });
    }
    expect(Object.values(admin).some(value => value.scrolls)).toBe(true);
    expect(Object.values(admin).some(value => !value.scrolls)).toBe(true);
    for (const [route, value] of Object.entries(admin)) {
      expect(value.windowScroll, route).toBe(0);
      expect(value.documentHeight, route).toBeLessThanOrEqual(700);
      expect(value.boxes, route).toEqual([[0, 64], [64, 1440]]);
      expect(value.clientWidth, route).toBe(admin["/admin/tags"].clientWidth);
    }
    // Both settings anchors share the same page column; the internal gutter keeps its left edge fixed.
    expect(admin["/admin/settings#settings-account"].pageLeft).toBe(admin["/admin/settings#settings-site"].pageLeft);

    // A client-side admin navigation starts the next page at its top.
    await page.goto("/admin/settings#settings-account");
    await page.locator("#admin-main").evaluate(element => { element.scrollTop = element.scrollHeight; });
    await expect.poll(() => page.locator("#admin-main").evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    await page.locator(".lk-rail").getByRole("link", { name: "素材", exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/media$/);
    await expect.poll(() => page.locator("#admin-main").evaluate(element => element.scrollTop)).toBeLessThanOrEqual(1);

    // Confirming a backup locks scrolling without moving the settings column or the rail.
    await page.goto("/admin/settings#settings-backup");
    const before = await page.evaluate(() => [".lk-rail", ".lk-data-management"].map(selector => {
      const box = document.querySelector(selector)!.getBoundingClientRect();
      return [Math.round(box.left), Math.round(box.right)];
    }));
    await page.getByRole("button", { name: "立即备份", exact: true }).click();
    await expect(page.locator(".confirm-dialog")).toBeVisible();
    expect(await page.evaluate(() => document.body.hasAttribute("data-scroll-locked"))).toBe(true);
    const after = await page.evaluate(() => [".lk-rail", ".lk-data-management"].map(selector => {
      const box = document.querySelector(selector)!.getBoundingClientRect();
      return [Math.round(box.left), Math.round(box.right)];
    }));
    expect(after).toEqual(before);
    await page.keyboard.press("Escape");
  } finally { await browser.close(); }
});
