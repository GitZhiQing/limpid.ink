import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { createArticle, origin, publishArticle, sameOrigin, session } from "./support";
import { artifact } from "../support/scratch";

test("文章列表按显示日期的年份分组，归档年份后显示整年数量", async ({ page, context }) => {
  await session(context);
  const suffix = randomUUID().slice(0, 6);
  const posts = [["旧年", "2024-05-06"], ["跨年", "2025-01-02"], ["今年", "2026-03-04"], ["今年末", "2026-06-07"]];
  for (const [index, [name, day]] of posts.entries()) {
    await publishArticle(context.request, await createArticle(context.request, {
      title: `${name} ${suffix}`, slug: `year-${suffix}-${index}`, publishedAt: `${day}T08:00:00+08:00`
    }));
  }
  await page.goto(`${origin}/archive?q=${suffix}`);
  const list = page.locator("#archive-list");
  await expect(page.locator(".archive-summary")).toHaveCount(0);
  await expect(list.locator(".post-year")).toHaveText(["2026 (2)", "2025 (1)", "2024 (1)"]);
  await expect(list.locator(".post-row time")).toHaveText(["06.07", "03.04", "01.02", "05.06"]);
  await page.goto(`${origin}/archive?q=${suffix}&order=asc`);
  await expect(list.locator(".post-year")).toHaveText(["2024 (1)", "2025 (1)", "2026 (2)"]);
  await expect(list.locator(".post-row time")).toHaveText(["05.06", "01.02", "03.04", "06.07"]);
});

// The home settings: how the rest of the articles are ordered, and the pinned ones listed in the order
// the home page shows them; a hand-made order is set by dragging (or Alt ↑ ↓) and saved with the rest.
test("首页设置：排序方式、置顶文章列表与拖拽自定义顺序", async ({ page, context }) => {
  const faults: string[] = []; page.on("pageerror", error => faults.push(error.message));
  await session(context);
  const original = await (await context.request.get("/api/admin/settings")).json();
  const suffix = randomUUID().slice(0, 6);
  const titles = ["甲", "乙", "丙"].map(name => `置顶${name} ${suffix}`);
  for (const title of titles) await publishArticle(context.request, await createArticle(context.request, { title, slug: `pin-${suffix}-${titles.indexOf(title)}`, pinned: true }));
  try {
    await page.goto("/admin/settings/writing#home");
    const home = page.locator("#home");
    const list = home.getByRole("list", { name: "置顶文章" });
    const mine = list.locator("li").filter({ hasText: suffix });
    // By update, newest first: the last one published is on top. No handles until the order is 自定义.
    await expect(mine).toHaveCount(3);
    await expect(mine.first()).toContainText(titles[2]);
    await expect(list.getByRole("button", { name: /^拖动/ })).toHaveCount(0);
    // How the rest are ordered and how many share one line: "按 [更新时间|发布时间] 从新到旧，列 [5] 篇".
    const order = home.getByRole("group", { name: "文章排序", exact: true }), count = home.getByRole("spinbutton", { name: "文章数量", exact: true });
    const [orderBox, countBox] = [await order.boundingBox(), await count.boundingBox()];
    expect(Math.abs((orderBox!.y + orderBox!.height / 2) - (countBox!.y + countBox!.height / 2))).toBeLessThanOrEqual(2);
    await order.getByRole("button", { name: "发布时间" }).click();

    // 自定义 keeps the order on screen, then a drag moves the top one to the bottom of ours.
    await home.getByRole("group", { name: "置顶文章排序" }).getByRole("button", { name: "自定义" }).click();
    await expect(mine.first()).toContainText(titles[2]);
    const handle = (title: string) => list.getByRole("button", { name: `拖动《${title}》调整顺序` });
    const from = await handle(titles[2]).boundingBox(), to = await handle(titles[0]).boundingBox();
    await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2);
    await page.mouse.down();
    await page.mouse.move(from!.x + from!.width / 2, from!.y + 20, { steps: 4 });
    await page.mouse.move(to!.x + to!.width / 2, to!.y + to!.height / 2 + 4, { steps: 12 });
    await page.mouse.up();
    await expect(mine.last()).toContainText(titles[2]);
    // Alt ↑ on a handle moves that article up one place.
    await handle(titles[2]).focus();
    await page.keyboard.press("Alt+ArrowUp");
    await expect(mine.nth(1)).toContainText(titles[2]);
    const expected = await mine.locator(".home-pinned-title").allTextContents();
    await page.screenshot({ path: artifact("home-order-settings.png"), fullPage: true });

    await expect(page.locator(".lk-toast")).toContainText("设置已保存");
    const saved = (await (await context.request.get("/api/admin/settings")).json()).values;
    expect(saved.homeOrder).toBe("published");
    expect(saved.homePinnedOrder).toBe("custom");
    expect(saved.homePinnedIds.length).toBeGreaterThanOrEqual(titles.length);

    // The home page follows the saved order, and it survives a reload of the settings.
    await page.goto(`${origin}/`);
    const shown = (await page.getByRole("list", { name: "置顶文章" }).locator(".post-title").allTextContents()).filter(title => title.includes(suffix));
    expect(shown).toEqual(expected);
    // The rest are labelled by the order chosen (the list may be empty on this test site).
    await expect(page.locator('ol[aria-label="最近发布文章"]')).toHaveCount(1);
    await page.goto("/admin/settings/writing#home");
    await expect(page.locator("#home").getByRole("group", { name: "置顶文章排序" }).getByRole("button", { name: "自定义" })).toHaveAttribute("aria-pressed", "true");
    expect(await page.locator("#home").getByRole("list", { name: "置顶文章" }).locator("li").filter({ hasText: suffix }).locator(".home-pinned-title").allTextContents()).toEqual(expected);
    expect(faults).toEqual([]);
  } finally {
    // Leave the shared site as it was for later specs: settings back, these articles unpinned.
    const current = await (await context.request.get("/api/admin/settings")).json();
    expect((await context.request.put("/api/admin/settings", { headers: sameOrigin, data: { expectedVersion: current.version, values: original.values } })).status()).toBe(200);
    const posts = (await (await context.request.get("/api/admin/posts")).json()).items as { id: string; title: string }[];
    for (const post of posts.filter(item => item.title.includes(suffix))) {
      const article = await (await context.request.get(`/api/admin/posts/${post.id}`)).json();
      const { title, slug, markdown, categoryId, tagIds, publishedAt } = article.draft;
      const draft = await (await context.request.put(`/api/admin/posts/${post.id}/draft`, { headers: sameOrigin, data: { expectedVersion: article.version, draft: { title, slug, markdown, categoryId, tagIds, publishedAt, pinned: false } } })).json();
      await publishArticle(context.request, draft);
    }
  }
});
