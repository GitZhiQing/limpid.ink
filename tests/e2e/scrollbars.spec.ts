import { expect, test, chromium, type BrowserContext, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { openDatabase } from "../../src/server/db";
import { createAuthentication } from "../../src/server/auth";
import { readConfig } from "../../src/server/config";

// Headless browsers hide scrollbars, which hides the very jump this guards against: launch one that
// draws them, as a desktop browser does.
const origin = "http://127.0.0.1:3100";
async function session(context: BrowserContext) {
  const database = openDatabase(process.env.E2E_DATABASE_PATH!);
  try {
    const config = readConfig({ APP_URL: origin, DATABASE_PATH: process.env.E2E_DATABASE_PATH, AUTH_SECRET: process.env.E2E_AUTH_SECRET });
    const response = await createAuthentication(database, config).handler(new Request(`${origin}/api/auth/sign-in/email`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ email: process.env.E2E_ADMIN_EMAIL, password: process.env.E2E_ADMIN_PASSWORD }) }));
    expect(response.status).toBe(200);
    for (const cookie of response.headers.getSetCookie()) { const first = cookie.split(";")[0], equal = first.indexOf("="); await context.addCookies([{ name: first.slice(0, equal), value: first.slice(equal + 1), url: origin, httpOnly: true, sameSite: "Lax" }]); }
  } finally { database.sqlite.close(); }
}
const edges = (page: Page, selectors: string[]) => page.evaluate(list => ({
  boxes: list.map(selector => { const box = document.querySelector(selector)!.getBoundingClientRect(); return [Math.round(box.left), Math.round(box.right)]; }),
  scrolls: document.documentElement.scrollHeight > innerHeight
}), selectors);

test("页面切换、打开抽屉和确认框时，内容不因滚动条出现而左右跳动", async () => {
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
    for (const route of ["/admin/posts", "/admin/account", "/admin/settings", "/admin/taxonomy"]) { await page.goto(route); admin[route] = await edges(page, [".admin-content", ".admin-page-heading"]); }
    expect(Object.values(admin).some(value => value.scrolls)).toBe(true);
    expect(Object.values(admin).some(value => !value.scrolls)).toBe(true);
    expect(new Set(Object.values(admin).map(value => JSON.stringify(value.boxes))).size, JSON.stringify(admin)).toBe(1);

    // A confirmation over the drawer locks scrolling without pushing the page aside.
    await page.goto("/admin/posts");
    await page.locator("[data-drawer-trigger]").first().click();
    // Measure once the drawer has finished sliding in.
    await page.locator(".admin-drawer-panel").evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)));
    const withDrawer = await edges(page, [".admin-page-heading", ".admin-drawer-panel"]);
    await page.locator(".admin-drawer-panel .text-button.danger").click();
    await expect(page.locator(".confirm-dialog")).toBeVisible();
    expect(await page.evaluate(() => document.body.hasAttribute("data-scroll-locked"))).toBe(true);
    expect((await edges(page, [".admin-page-heading", ".admin-drawer-panel"])).boxes).toEqual(withDrawer.boxes);
    await page.keyboard.press("Escape");
    // Stepping through items keeps the drawer's text column the same width.
    const widths: number[] = [];
    for (let step = 0; step < 3; step++) {
      widths.push(await page.locator(".drawer-scroll").evaluate(element => element.clientWidth));
      await page.locator(".admin-drawer-panel").focus(); await page.keyboard.press("ArrowDown");
    }
    expect(new Set(widths).size).toBe(1);
  } finally { await browser.close(); }
});
