import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { auditArrows, auditControls } from "./control-audit";
import { origin, owner } from "./support";
import { artifact } from "../support/scratch";

test("桌面、390px、320px 的编辑网格、吸顶页头与 SSR 阅读", async ({ page, context, browser }) => {
  test.setTimeout(150000);
  await context.request.post("/api/auth/sign-in/email", { headers: { Origin: origin }, data: { email: owner.email, password: owner.password } });
  let article = await (await context.request.post("/api/admin/posts", { headers: { Origin: origin }, data: {} })).json();
  const slug = `visual-${randomUUID().slice(0, 8)}`;
  const markdown = "版式验证内容由真实接口写入 SQLite。\n\n## 代码\n\n```ts\nconst bilingualText = '中文 English 123，。';\nconst longLine = '" + "code-".repeat(150) + "';\n```\n\n$$\n\\bar{x} = \\frac{1}{n}\\sum_{i=1}^{n} x_i\n$$\n\n| 中文 | English |\n| --- | --- |\n| 字体与数字 | 123 |";
  article = await (await context.request.put(`/api/admin/posts/${article.id}/draft`, { headers: { Origin: origin }, data: { expectedVersion: article.version, draft: { title: "中文 English 123 · 版式验证", slug, markdown, categoryId: null, tagIds: [], pinned: true, publishedAt: null } } })).json();
  const publish = await context.request.post(`/api/admin/posts/${article.id}/publish`, { headers: { Origin: origin }, data: { expectedVersion: article.version, revisionId: article.draft.id } });
  expect(publish.status()).toBe(200);
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const titlePositions: number[] = [];
    for (const route of ["/", "/archive", "/moments", "/about"]) {
      await page.goto(route);
      const geometry = await page.evaluate(() => {
        const sheet = document.querySelector(".sheet")!;
        const heading = document.querySelector(".page-heading")!.getBoundingClientRect();
        const header = document.querySelector(".site-header")!;
        return { sheetWidth: sheet.getBoundingClientRect().width, clientWidth: document.documentElement.clientWidth, background: getComputedStyle(sheet).backgroundColor, headerPosition: getComputedStyle(header).position, headingX: heading.x, overflow: document.documentElement.scrollWidth - innerWidth, brandSize: getComputedStyle(document.querySelector(".brand-name")!).fontSize, headingFamily: getComputedStyle(document.querySelector(".page-heading")!).fontFamily, navSize: getComputedStyle(document.querySelector(".navigation")!).fontSize };
      });
      expect(geometry.headingFamily, `${route} page heading is sans`).toContain("Limpid Sans SC");
      expect(geometry.headingFamily, `${route} page heading is not serif`).not.toContain("Limpid Serif SC");
      // The reading surface is the whole page now; there is no fixed-width sheet on a grey surround.
      expect(Math.abs(geometry.sheetWidth - geometry.clientWidth), `${route} full-width sheet`).toBeLessThanOrEqual(20);
      expect(geometry.background).toBe("rgb(255, 255, 255)");
      expect(geometry.headerPosition).toBe("sticky");
      expect(geometry.overflow).toBeLessThanOrEqual(1);
      titlePositions.push(geometry.headingX);
      if (route === "/") {
        // The pinned tag has its own column, so every article title starts on the same line.
        const titleXs = await page.locator(".post-title").evaluateAll(items => items.map(item => Math.round(item.getBoundingClientRect().x)));
        expect(Math.max(...titleXs) - Math.min(...titleXs), `${width}px post titles align past the pinned column`).toBeLessThanOrEqual(1);
      }
    }
    expect(Math.max(...titlePositions) - Math.min(...titlePositions)).toBeLessThanOrEqual(1);
    if (width === 1280) {
      await page.goto("/");
      const firstTitle = page.locator(".post-title").first();
      expect(await firstTitle.evaluate(element => getComputedStyle(element).textDecorationLine)).toBe("none");
      await firstTitle.hover();
      expect(await firstTitle.evaluate(element => ({ line: getComputedStyle(element).textDecorationLine, thickness: getComputedStyle(element).textDecorationThickness }))).toEqual({ line: "underline", thickness: "2px" });
      await page.mouse.move(0, 0);
    }
    await page.goto(`/posts/${slug}`);
    await expect(page.locator(".prose")).toContainText("版式验证内容由真实接口写入 SQLite");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    expect(await page.locator(".article-title").evaluate(element => parseFloat(getComputedStyle(element).fontSize))).toBe(width <= 640 ? 20 : 22);
    // Article body 15px at every width (spec §2).
    expect(await page.locator(".prose").evaluate(element => getComputedStyle(element).fontSize)).toBe("15px");
    await page.screenshot({ path: artifact(`reading-${width}.png`), fullPage: true });
    // The article footer links are text buttons: an icon plus words, blue on hover with no underline.
    if (width > 640) {
      const footer = page.locator(".article-end");
      for (const name of ["返回归档", "回到顶部"]) {
        const link = footer.getByRole("link", { name });
        await expect(link.locator("svg.icon")).toHaveCount(1);
        await link.hover();
        const drawn = await link.evaluate(element => [element, ...element.querySelectorAll("*")]
          .filter(node => getComputedStyle(node).textDecorationLine.includes("underline") && getComputedStyle(node).textDecorationColor !== "rgba(0, 0, 0, 0)")
          .map(node => node.textContent));
        expect(drawn).toEqual([]);
        await expect.poll(() => link.evaluate(element => getComputedStyle(element).color)).toBe("rgb(10, 122, 255)");
      }
      await page.mouse.move(0, 0);
      await auditArrows(page, `/posts/${slug} ${width}px`);
    }
  }
  const withoutJS = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 900 } });
  try {
    const reader = await withoutJS.newPage();
    const response = await reader.goto(`${origin}/posts/${slug}`);
    expect(response?.status()).toBe(200);
    await expect(reader.locator(".prose")).toContainText("版式验证内容由真实接口写入 SQLite");
    await expect(reader.locator(".prose .code-block")).toHaveCount(1);
    await expect(reader.locator(".katex")).toHaveCount(1);
    await expect(reader.getByRole("link", { name: "返回归档" }).first()).toBeVisible();
  } finally { await withoutJS.close(); }
  expect((await context.request.get("/a-page-that-does-not-exist")).status()).toBe(404);
  // Reuses this session: an extra login per spec would exhaust the shared per-minute login limit.
  await auditControls(page, ["/archive", `/posts/${slug}`, "/moments", "/about", "/a-page-that-does-not-exist", "/admin/data", "/admin/posts", `/admin/posts/${article.id}`, "/admin/moments", "/admin/media", "/admin/categories", "/admin/tags", "/admin/trash", "/admin/settings#settings-site", "/admin/settings#settings-account"]);

  // The signed-in owner gets a row of admin shortcuts above the paper; readers get no trace of it.
  const reader = await browser.newContext();
  try {
    const anonymous = await reader.newPage();
    await anonymous.goto(`${origin}/posts/${slug}`);
    await expect(anonymous.locator(".prose")).toContainText("版式验证内容");
    await expect(anonymous.locator(".owner-bar")).toHaveCount(0);
    expect(await anonymous.content()).not.toMatch(/owner-bar|aria-label="后台导航"|\/admin\/posts/);
    expect(await anonymous.locator(".site-header").evaluate(element => element.getBoundingClientRect().top)).toBe(0);
    expect((await reader.request.get(`${origin}/admin/posts/by-slug/${slug}`, { maxRedirects: 0 })).headers().location).toBe("/admin/login");
  } finally { await reader.close(); }
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    for (const route of ["/", "/archive", "/moments", "/about", `/posts/${slug}`]) {
      await page.goto(route);
      const bar = page.getByRole("navigation", { name: "后台导航" });
      await expect(bar).toBeVisible();
      await expect(bar.getByRole("link", { name: "文章", exact: true })).toHaveAttribute("href", "/admin/posts");
      // "后台" names the row: it is not a link and must not share the links' colour.
      await expect(bar.getByRole("link", { name: "后台", exact: true })).toHaveCount(0);
      const colours = await page.evaluate(() => [".owner-bar-label", ".owner-bar a"].map(selector => getComputedStyle(document.querySelector(selector)!).color));
      expect(colours[0], `${route} ${width}px label vs link colour`).not.toBe(colours[1]);
      const geometry = await page.evaluate(() => ({ bar: document.querySelector(".owner-bar")!.getBoundingClientRect().bottom, header: document.querySelector(".site-header")!.getBoundingClientRect().top, overflow: document.documentElement.scrollWidth - innerWidth }));
      expect(geometry.bar, `${route} ${width}px owner bar above the header`).toBeLessThanOrEqual(geometry.header);
      expect(geometry.overflow, `${route} ${width}px horizontal overflow`).toBeLessThanOrEqual(1);
    }
  }
  await auditControls(page, ["/", `/posts/${slug}`], [1280, 390]);
  await page.goto("/about");
  await expect(page.getByRole("link", { name: "编辑关于" })).toHaveAttribute("href", "/admin/posts/about");
  await page.goto(`/posts/${slug}`);
  await page.getByRole("link", { name: "编辑本文" }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/posts/${article.id}$`));
  expect((await context.request.get("/admin/posts/by-slug/no-such-article")).status()).toBe(404);
});
