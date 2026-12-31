import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { createArticle, origin, session } from "./support";

const dark = "rgb(10, 10, 10)", light = "rgb(255, 255, 255)";

test("主题：跟随系统起步、前后台共享、切换按钮与无脚本阅读", async ({ browser }) => {
  test.setTimeout(120000);

  // The server applies an explicit cookie before the first paint.
  const request = await browser.newContext();
  try {
    const withCookie = await (await request.request.get(`${origin}/`, { headers: { cookie: "limpid-theme=dark" } })).text();
    expect(withCookie).toMatch(/<html[^>]*data-theme="dark"/);
    expect(withCookie).toMatch(/data-theme-choice="dark"/);
    expect(withCookie).toMatch(/href="\/icons\/favicon-dark\.svg"/);
    expect(withCookie).not.toMatch(/favicon-light\.svg/);
    const withoutCookie = await (await request.request.get(`${origin}/`)).text();
    expect(withoutCookie).not.toMatch(/<html[^>]*data-theme="(light|dark)"/);
    expect(withoutCookie).toMatch(/data-theme-choice="system"/);
    expect(withoutCookie).toMatch(/href="\/icons\/favicon-light\.svg"[^>]*media="\(prefers-color-scheme: light\)"/);
    expect(withoutCookie).toMatch(/href="\/icons\/favicon-dark\.svg"[^>]*media="\(prefers-color-scheme: dark\)"/);
  } finally { await request.close(); }

  const system = await browser.newContext({ colorScheme: "dark", viewport: { width: 1280, height: 900 } });
  try {
    const page = await system.newPage();
    await page.goto(`${origin}/`, { waitUntil: "networkidle" });
    expect(await page.evaluate(() => ({ theme: document.documentElement.dataset.theme, bg: getComputedStyle(document.body).backgroundColor }))).toEqual({ theme: undefined, bg: dark });
    expect(await page.evaluate(() => { const probe = document.createElement("span"); document.body.append(probe); probe.style.color = "var(--danger)"; const value = getComputedStyle(probe).color; probe.remove(); return value; })).toBe("rgb(245, 245, 245)");

    const toggle = page.getByRole("button", { name: "深色模式" });
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(await page.evaluate(() => ({ theme: document.documentElement.dataset.theme, bg: getComputedStyle(document.body).backgroundColor, cookie: document.cookie }))).toEqual({ theme: "light", bg: light, cookie: "limpid-theme=light" });
    expect(await page.evaluate(() => Array.from(document.querySelectorAll('link[rel="icon"]')).map(link => [link.getAttribute("href"), link.getAttribute("media")]))).toEqual([["/icons/favicon-light.svg", null]]);
    // The explicit choice wins over the system preference, and survives a reload.
    await page.reload({ waitUntil: "networkidle" });
    expect(await page.evaluate(() => ({ theme: document.documentElement.dataset.theme, bg: getComputedStyle(document.body).backgroundColor }))).toEqual({ theme: "light", bg: light });

    // The same browser preference is already in effect in the admin, whose semantic roles stay functional.
    await page.goto(`${origin}/admin/login`, { waitUntil: "networkidle" });
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("light");
    expect(await page.evaluate(() => { const probe = document.createElement("span"); document.body.append(probe); probe.style.color = "var(--danger)"; const value = getComputedStyle(probe).color; probe.remove(); return value; })).not.toBe("rgb(10, 10, 10)");

    // The same button flips the explicit choice back to dark on every surface.
    await page.locator(".login-shell .theme-toggle").click();
    await expect(page.locator(".login-shell .theme-toggle")).toHaveAttribute("aria-pressed", "true");
    expect(await page.evaluate(() => ({ theme: document.documentElement.dataset.theme, bg: getComputedStyle(document.body).backgroundColor, cookie: document.cookie }))).toEqual({ theme: "dark", bg: dark, cookie: "limpid-theme=dark" });
    expect(await page.evaluate(() => Array.from(document.querySelectorAll('link[rel="icon"]')).map(link => link.getAttribute("href")))).toEqual(["/icons/favicon-dark.svg"]);
  } finally { await system.close(); }

  const withoutJS = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
  try {
    await withoutJS.addCookies([{ name: "limpid-theme", value: "dark", domain: "127.0.0.1", path: "/" }]);
    const page = await withoutJS.newPage();
    await page.goto(`${origin}/`, { waitUntil: "load" });
    expect(await page.evaluate(() => ({ theme: document.documentElement.dataset.theme, bg: getComputedStyle(document.body).backgroundColor, heading: document.querySelector("h1")?.textContent }))).toEqual({ theme: "dark", bg: dark, heading: "首页" });
  } finally { await withoutJS.close(); }

  const systemWithoutJS = await browser.newContext({ javaScriptEnabled: false, colorScheme: "dark", viewport: { width: 390, height: 844 } });
  try {
    const page = await systemWithoutJS.newPage();
    await page.goto(`${origin}/`, { waitUntil: "load" });
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(dark);
  } finally { await systemWithoutJS.close(); }
});

test("主题切换不重建编辑器：内容、焦点和撤销历史保留", async ({ context, page }) => {
  test.setTimeout(120000);
  await session(context);
  const slug = `theme-${randomUUID().slice(0, 8)}`;
  const article = await createArticle(context.request, { title: `主题切换 ${slug}`, slug, markdown: "初始正文" });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${origin}/admin/posts/${article.id}`, { waitUntil: "networkidle" });
  const source = page.locator(".cm-content");
  await source.waitFor();
  await source.click();
  await page.keyboard.type("theme-check");
  await expect(source).toContainText("theme-check");
  const navigationCount = await page.evaluate(() => performance.getEntriesByType("navigation").length);

  await page.locator(".lk-rail .theme-toggle").click();
  await page.waitForTimeout(120);
  expect(await page.evaluate(() => ({ theme: document.documentElement.dataset.theme, bg: getComputedStyle(document.querySelector(".article-workspace")!).backgroundColor, nav: performance.getEntriesByType("navigation").length }))).toEqual({ theme: "dark", bg: dark, nav: navigationCount });
  expect(await page.evaluate(() => Array.from(document.querySelectorAll(".lk-brand-icon rect, .lk-brand-icon path")).map(shape => getComputedStyle(shape).fill))).toEqual(["rgb(10, 10, 10)", "rgb(245, 245, 245)", "rgb(90, 165, 255)"]);
  await expect(source).toContainText("theme-check");
  await source.click();
  await page.keyboard.press("Control+z");
  await expect(source).not.toContainText("theme-check");
  await expect(source).toContainText("初始正文");
});
