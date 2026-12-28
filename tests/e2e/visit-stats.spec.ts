import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import { createArticle, origin, publishArticle, sameOrigin, session } from "./support";

test("网站访问：只记录读者可见的页面，可查看单日热门文章，停用后保留历史", async ({ page, context, browser, request }) => {
  await session(context);
  const admin = context.request;
  const slug = `visits-${randomUUID().slice(0, 8)}`;
  const title = `访问统计 ${slug}`;
  await publishArticle(admin, await createArticle(admin, { slug, title }));
  const reader = await browser.newPage();
  const views: unknown[] = [];
  reader.on("request", req => { if (req.url() === `${origin}/api/views`) views.push(req.postDataJSON()); });
  const stats = page.getByRole("region", { name: "网站访问" });
  const toggle = page.getByRole("switch", { name: "网站访问统计" });
  const savedPageViews = async () => (await (await admin.get("/api/admin/settings")).json()).values.pageViews;
  const visit = async (navigate: () => Promise<unknown>) => {
    const response = reader.waitForResponse(`${origin}/api/views`);
    await navigate();
    expect((await response).status()).toBe(204);
  };
  const ownerVisit = async (navigate: () => Promise<unknown>) => {
    const response = page.waitForResponse(`${origin}/api/views`);
    await navigate();
    expect((await response).status()).toBe(204);
  };
  const report = { headers: sameOrigin, data: { type: "home" } };
  try {
    await page.goto("/admin/data");
    await expect(stats).toContainText("尚未开启");
    await stats.getByRole("link", { name: "前往设置" }).click();
    await expect(toggle).not.toBeChecked();
    await toggle.check();
    await expect.poll(savedPageViews).toBe(true);
    await toggle.uncheck();
    await expect.poll(savedPageViews).toBe(false);
    await expect(toggle).not.toBeChecked();
    await toggle.check();
    await expect.poll(savedPageViews).toBe(true);
    expect((await request.post("/api/views", { data: report.data })).status()).toBe(403);
    expect((await request.post("/api/views", { headers: sameOrigin, data: { type: "home", views: 10 } })).status()).toBe(400);
    expect((await admin.post("/api/views", { headers: sameOrigin, data: { type: "home", visitor: "owner" } })).status()).toBe(400);
    expect((await admin.post("/api/views", report)).status()).toBe(204);
    await ownerVisit(() => page.goto(`/posts/${slug}`));
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    await visit(() => reader.goto(`${origin}/`));
    await visit(() => reader.getByRole("link", { name: "归档", exact: true }).click());
    await reader.getByRole("searchbox").fill(slug);
    await expect(reader).toHaveURL(/q=/);
    await visit(() => reader.getByRole("link", { name: title, exact: true }).click());
    await visit(() => reader.reload());
    await reader.goto(`${origin}/posts/not-a-real-${slug}`);
    await expect(reader.getByRole("heading", { name: "没有找到这页" })).toBeVisible();
    await visit(() => reader.goto(`${origin}/about`));
    expect(views).toEqual([{ type: "home" }, { type: "archive" }, { type: "article", slug }, { type: "article", slug }, { type: "about" }]);
    await page.goto("/admin/data");
    await expect(stats.locator("dd")).toHaveText(["5", "2", "5"]);
    const ownerVisits = stats.locator(".lk-visit-owner");
    await expect(ownerVisits).toContainText("作者访问");
    await expect(ownerVisits).not.toContainText("不计入上方统计");
    await expect(ownerVisits).toHaveAttribute("title", "作者登录后的访问，不计入上方统计");
    await expect(ownerVisits).toContainText("2 次");
    await expect(stats.locator(".lk-visit-bars button")).toHaveCount(30);
    await stats.getByRole("button", { name: "近 7 天" }).click();
    const bars = stats.locator(".lk-visit-bars button");
    await expect(bars).toHaveCount(7);
    await expect(ownerVisits).toContainText("2 次");
    await bars.last().click();
    await expect(stats.getByRole("link", { name: title })).toHaveAttribute("href", `/posts/${slug}`);
    await expect(stats.getByRole("listitem")).toContainText("2 次");
    await page.keyboard.press("ArrowLeft"); await page.keyboard.press("Enter");
    await expect(stats).toContainText("这一天未开启");
    await stats.getByRole("button", { name: "查看整段时间" }).click();
    await stats.getByRole("button", { name: "近 30 天" }).click();
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 780 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    await page.goto("/admin/settings/site");
    await toggle.uncheck();
    await expect.poll(savedPageViews).toBe(false);
    expect((await request.post("/api/views", report)).status()).toBe(204);
    await page.goto("/admin/data");
    await expect(stats).toContainText("统计已关闭");
    await expect(stats.locator("dd")).toHaveText(["5", "2", "5"]);
    await expect(ownerVisits).toContainText("2 次");
  } finally {
    await reader.close();
    const current = await (await admin.get("/api/admin/settings")).json();
    if (current.values.pageViews) await admin.put("/api/admin/settings", { headers: sameOrigin, data: { expectedVersion: current.version, values: { ...current.values, pageViews: false } } });
  }
});
