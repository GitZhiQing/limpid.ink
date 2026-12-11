import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import path from "node:path";

const origin = "http://127.0.0.1:3100";
test("真实内容管理：设置、分类标签、小记与归档历史恢复", async ({ page, context, browser }) => {
  const faults: string[] = [];
  page.on("pageerror", error => faults.push(error.message));
  expect((await context.request.post("/api/auth/sign-in/email", { headers: { Origin: origin }, data: { email: process.env.E2E_ADMIN_EMAIL, password: process.env.E2E_ADMIN_PASSWORD } })).status()).toBe(200);
  const suffix = randomUUID().slice(0, 8);
  const anonymous = await browser.newContext();
  try {
    const reader = await anonymous.newPage();
    expect((await anonymous.request.get(`${origin}/api/admin/settings`)).status()).toBe(401);
    expect((await anonymous.request.post(`${origin}/api/admin/moments`, { headers: { Origin: origin }, data: { id: randomUUID(), text: "不应写入" } })).status()).toBe(401);
    // New categories and tags are made in the drawer; the address name is checked as it is typed.
    await page.goto("/admin/taxonomy");
    const add = page.getByRole("button", { name: "新增", exact: true });
    await add.click();
    const createDrawer = page.getByRole("complementary", { name: "新增分类" });
    await expect(createDrawer).toBeVisible();
    await expect(page).toHaveURL(/\?item=taxonomy%3Anew$/);
    await createDrawer.getByRole("textbox", { name: "名称", exact: true }).fill("随笔管理测试");
    const slugField = createDrawer.getByRole("textbox", { name: "网址名（英文）", exact: true });
    await slugField.fill("Bad Slug");
    await expect(createDrawer.locator(".checklist li").first()).not.toHaveAttribute("data-ok");
    await expect(createDrawer.getByRole("button", { name: "创建分类", exact: true })).toBeDisabled();
    await slugField.fill(`essay-${suffix}`);
    await expect(createDrawer.locator(".checklist li[data-ok]")).toHaveCount(2);
    await createDrawer.getByRole("button", { name: "创建分类", exact: true }).click();
    // After creating, the drawer shows the new item and the table has it.
    await expect(page.getByRole("complementary", { name: "分类“随笔管理测试”详情" })).toBeVisible();
    await expect(page.locator(".admin-split")).toContainText("随笔管理测试");
    await page.keyboard.press("Escape");
    await expect(page.locator(".admin-drawer-panel")).toHaveCount(0);
    await expect(page).toHaveURL(/\/admin\/taxonomy$/);
    const category = (await (await context.request.get("/api/admin/taxonomy")).json()).categories.find((item: { slug: string }) => item.slug === `essay-${suffix}`);
    const tagA = await (await context.request.post("/api/admin/taxonomy", { headers: { Origin: origin }, data: { kind: "tag", name: "文字测试", slug: `text-${suffix}` } })).json();
    const tagB = await (await context.request.post("/api/admin/taxonomy", { headers: { Origin: origin }, data: { kind: "tag", name: "排版测试", slug: `type-${suffix}` } })).json();
    const postIds: string[] = [];
    for (let number = 0; number < 3; number++) {
      let post = await (await context.request.post("/api/admin/posts", { headers: { Origin: origin }, data: {} })).json();
      post = await (await context.request.put(`/api/admin/posts/${post.id}/draft`, { headers: { Origin: origin }, data: { expectedVersion: post.version, draft: { title: `归档历史验证 ${suffix} ${number}`, slug: `history-${suffix}-${number}`, markdown: `${number === 0 ? "特定关键词" : "其他关键词"}\n\n真实SQLite写入文章。`, categoryId: category.id, tagIds: number === 0 ? [tagA.id, tagB.id] : [tagA.id], pinned: false, publishedAt: null } } })).json();
      expect((await context.request.post(`/api/admin/posts/${post.id}/publish`, { headers: { Origin: origin }, data: { expectedVersion: post.version, revisionId: post.draft.id } })).status()).toBe(200);
      postIds.push(post.id);
    }
    const failedDelete = await context.request.delete(`/api/admin/taxonomy/${category.id}`, { headers: { Origin: origin }, data: { kind: "category", expectedVersion: category.version } });
    expect(failedDelete.status()).toBe(409);
    // Rename in the drawer; the address name stays and the drawer lists the articles that use it.
    await page.reload();
    const categoryRow = page.locator(`tr[data-drawer-key="category:${category.id}"]`);
    await categoryRow.locator("td").first().click();
    const itemDrawer = page.getByRole("complementary", { name: "分类“随笔管理测试”详情" });
    await expect(itemDrawer.locator(".plain-list li")).toHaveCount(3);
    await expect(itemDrawer.locator(".plain-list")).toContainText("公开版");
    await expect(itemDrawer.getByRole("button", { name: "删除（在用）", exact: true })).toBeDisabled();
    await itemDrawer.getByRole("textbox", { name: "名称", exact: true }).fill("随笔新名称");
    await itemDrawer.getByRole("button", { name: "改名", exact: true }).click();
    // The drawer is named after the item, so it now carries the new name.
    await expect(page.getByRole("complementary", { name: "分类“随笔新名称”详情" }).getByRole("status").filter({ hasText: "名称已修改" })).toBeVisible();
    await expect(categoryRow).toContainText("随笔新名称");
    const renamed = (await (await context.request.get("/api/admin/taxonomy?managed=1")).json()).categories.find((item: { id: string }) => item.id === category.id);
    expect(renamed.slug).toBe(`essay-${suffix}`); expect(renamed.name).toBe("随笔新名称");
    // Escape closes it and focus goes back to the row's button.
    await page.keyboard.press("Escape");
    await expect(categoryRow.locator("[data-drawer-trigger]")).toBeFocused();

    await reader.goto(`${origin}/archive?category=essay-${suffix}`);
    await expect(reader.locator("#archive-list .post-row")).toHaveCount(3);
    await reader.getByRole("button", { name: "文字测试", exact: true }).click();
    await reader.getByRole("button", { name: "排版测试", exact: true }).click();
    await expect(reader.locator("#archive-list .post-row")).toHaveCount(1);
    await expect(reader.locator(".archive-summary")).toContainText("1 /");
    expect(new URL(reader.url()).searchParams.getAll("tag")).toEqual([tagA.slug, tagB.slug].sort());
    const filtered = reader.url();
    const keyword = reader.getByRole("searchbox");
    const historyLength = await reader.evaluate(() => history.length);
    await keyword.fill("特定"); await keyword.fill("特定关键词");
    await expect(reader.locator("#archive-list .post-row")).toHaveCount(1);
    expect(await reader.evaluate(() => history.length)).toBe(historyLength + 1);
    await keyword.press("Enter");
    const searched = reader.url();
    await keyword.fill("其他关键词");
    await expect(reader.locator("#archive-list .post-row")).toHaveCount(0);
    await reader.goBack();
    await expect(reader).toHaveURL(searched);
    await expect(keyword).toHaveValue("特定关键词");
    await expect(reader.locator("#archive-list .post-row")).toHaveCount(1);
    await reader.goBack();
    await expect(reader).toHaveURL(filtered);
    await expect(keyword).toHaveValue("");
    const beforeComposition = reader.url();
    await keyword.dispatchEvent("compositionstart");
    await keyword.fill("输入中");
    expect(reader.url()).toBe(beforeComposition);
    await keyword.dispatchEvent("compositionend");
    await expect(reader).toHaveURL(/q=/);
    await reader.goto(filtered);
    await expect(reader.locator("#archive-list .post-row")).toHaveCount(1);
    await reader.setViewportSize({ width: 390, height: 420 });
    await reader.locator("#archive-list .post-title").scrollIntoViewIfNeeded();
    const listY = await reader.evaluate(() => window.scrollY);
    expect(listY).toBeGreaterThan(0);
    await reader.locator("#archive-list .post-title").click();
    await expect(reader.getByRole("link", { name: "返回归档", exact: true }).first()).toHaveAttribute("href", new URL(filtered).pathname + new URL(filtered).search);
    await reader.getByRole("link", { name: "返回归档", exact: true }).first().click();
    await expect(reader).toHaveURL(filtered);
    await expect(reader.locator("#archive-list .post-row")).toHaveCount(1);
    await expect.poll(async () => Math.abs((await reader.evaluate(() => window.scrollY)) - listY)).toBeLessThanOrEqual(2);
    await reader.setViewportSize({ width: 1280, height: 900 });
    await reader.reload();
    await expect(reader.getByRole("button", { name: "排版测试", exact: true })).toHaveAttribute("aria-pressed", "true");
    await reader.goto(`${origin}/archive?category=unrecorded-${suffix}`);
    await expect(reader.locator("#archive-list .post-row")).toHaveCount(0);
    await reader.getByRole("button", { name: "清除筛选", exact: true }).click();
    await expect(reader).toHaveURL(`${origin}/archive`);
    await expect(reader.locator(".archive-summary")).toContainText("未筛选");
    // A failed read does not show stale totals for the new URL. Retry fetches the real database.
    await reader.route("**/api/posts?**", route => route.abort("failed"));
    await reader.getByRole("searchbox").fill(`request-failed-${suffix}`);
    await expect(reader.getByRole("alert")).toBeVisible();
    await expect(reader.locator(".archive-summary")).toContainText("读取失败");
    await reader.unroute("**/api/posts?**");
    await reader.getByRole("button", { name: "重试", exact: true }).click();
    await expect(reader.locator(".archive-summary")).toContainText("0 /");

    // The small-note editor only submits real text. Editing never mutates the public snapshot.
    // Writing happens in the drawer; the first save turns it into that moment's drawer.
    await page.goto("/admin/moments");
    await page.getByRole("button", { name: "写小记", exact: true }).click();
    await expect(page.getByRole("complementary", { name: "写一条小记" })).toBeVisible();
    await page.getByRole("textbox", { name: "小记文字", exact: true }).fill(`小记公开验证 ${suffix}`);
    await page.getByRole("button", { name: "保存草稿", exact: true }).click();
    await expect(page.locator(".drawer-footer [role=status]")).toContainText("已保存");
    const moment = (await (await context.request.get("/api/admin/moments")).json()).items.find((item: { text: string }) => item.text === `小记公开验证 ${suffix}`);
    expect((await (await anonymous.request.get(`${origin}/api/moments`)).json()).items.some((item: { id: string }) => item.id === moment.id)).toBe(false);
    await page.getByRole("button", { name: "发布小记", exact: true }).click();
    await page.getByRole("button", { name: "确认", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await reader.goto(`${origin}/moments`);
    await expect(reader.locator(".moment")).toContainText(`小记公开验证 ${suffix}`);
    await page.getByRole("textbox", { name: "小记文字", exact: true }).fill("私人小记更新不能泄露");
    await page.route(`**/api/admin/moments/${moment.id}`, route => route.abort("failed"));
    await page.getByRole("button", { name: "保存草稿", exact: true }).click();
    await expect(page.locator(".moment-compose .management-error")).toBeVisible();
    await expect(page.getByRole("textbox", { name: "小记文字", exact: true })).toHaveValue("私人小记更新不能泄露");
    await expect(page.locator(".drawer-footer [role=status]")).toContainText("未确认保存");
    expect((await (await context.request.get(`/api/admin/moments/${moment.id}`)).json()).text).toBe(`小记公开验证 ${suffix}`);
    await page.unroute(`**/api/admin/moments/${moment.id}`);
    await page.getByRole("button", { name: "保存草稿", exact: true }).click();
    await expect(page.locator(".drawer-footer [role=status]")).toContainText("已保存");
    await reader.reload();
    await expect(reader.locator(".moment")).not.toContainText("私人小记更新");
    await page.getByRole("button", { name: "撤回", exact: true }).click();
    await page.getByRole("button", { name: "确认", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await reader.reload(); await expect(reader.locator(".moment")).toHaveCount(0);
    // Populate only the isolated SQLite test DB; real same-time ordering is tested at service level.
    const feedIds: string[] = [];
    for (let index = 0; index < 14; index++) {
      const created = await (await context.request.post("/api/admin/moments", { headers: { Origin: origin }, data: { id: randomUUID(), text: `信息流条目 ${index}。${"短文字与留白。".repeat(24)}` } })).json();
      expect((await context.request.post(`/api/admin/moments/${created.id}/publish`, { headers: { Origin: origin }, data: { expectedVersion: created.version } })).status()).toBe(200);
      feedIds.push(created.id);
    }
    await reader.goto(`${origin}/moments`);
    await expect(reader.locator(".moment")).toHaveCount(6);
    const more = reader.getByRole("button", { name: "加载更早的小记", exact: true });
    await more.focus();
    await more.click();
    await expect(reader.locator(".moment")).toHaveCount(12);
    await expect.poll(() => reader.evaluate(() => document.activeElement?.classList.contains("moment"))).toBe(true);
    await more.focus(); await more.click();
    await expect(reader.locator(".moment")).toHaveCount(14);
    await expect(reader.locator(".feed-bottom p")).toHaveText("没有更早的小记了。");
    expect(await reader.evaluate(() => document.activeElement?.tagName)).not.toBe("BODY");
    const visibleIds = await reader.locator(".moment").evaluateAll(elements => elements.map(element => element.id));
    expect(new Set(visibleIds).size).toBe(14);
    // Each moment's time opens that moment's own page.
    await expect(reader.locator(`#${visibleIds[0]} a.moment-time`)).toHaveAttribute("href", `/moments/${visibleIds[0].replace("moment-", "")}`);
    await reader.goto(`${origin}/moments`);
    await reader.locator(".feed-sentinel").scrollIntoViewIfNeeded();
    await expect(reader.locator(".moment")).toHaveCount(12);
    expect(await reader.evaluate(() => document.activeElement?.classList.contains("moment"))).toBe(false);
    const noJS = await browser.newContext({ javaScriptEnabled: false });
    try {
      const staticPage = await noJS.newPage();
      await staticPage.goto(`${origin}/moments`);
      await expect(staticPage.locator(".moment")).toHaveCount(6);
      await staticPage.getByRole("link", { name: "更早的小记", exact: true }).click();
      await expect(staticPage.locator(".moment")).toHaveCount(6);
      const secondIds = await staticPage.locator(".moment").evaluateAll(elements => elements.map(element => element.id));
      expect(secondIds.some(id => visibleIds.slice(0, 6).includes(id))).toBe(false);
      await staticPage.goto(filtered);
      await expect(staticPage.locator(".post-row")).toHaveCount(1);
      await expect(staticPage.getByRole("button", { name: "应用筛选", exact: true })).toBeVisible();
    } finally { await noJS.close(); }

    const originalSettings = await (await context.request.get("/api/admin/settings")).json();
    await page.goto("/admin/settings");
    // Nothing to save yet; the home counts are explained by what they produce, live.
    await expect(page.getByRole("button", { name: "保存设置", exact: true })).toBeDisabled();
    await page.getByRole("spinbutton", { name: "最近更新数量", exact: true }).fill("2");
    await expect(page.locator(".home-sentence")).toContainText("最近更新的 2 篇");
    await expect(page.locator(".save-bar [data-dirty]")).toHaveText("有未保存的修改");
    await page.getByRole("button", { name: "撤销修改", exact: true }).click();
    await expect(page.getByRole("button", { name: "保存设置", exact: true })).toBeDisabled();
    // The preview drawer shows where a focused field appears: the description lives in search results.
    await page.getByRole("button", { name: "前台预览", exact: true }).click();
    await page.getByRole("textbox", { name: "站点描述", exact: true }).focus();
    const preview = page.getByRole("complementary", { name: "前台预览" });
    await expect(preview.getByRole("button", { name: "搜索结果", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(preview.locator(".serp-text[data-highlight]").first()).toBeVisible();
    // Focusing the site name switches the preview to the home page and marks where the name shows.
    await page.getByRole("textbox", { name: "站名", exact: true }).fill("Limpid.Ink 测试");
    await expect(preview.getByRole("button", { name: "首页", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(preview.locator(".mini-home-brand[data-highlight]")).toHaveText("Limpid.Ink 测试");
    await page.getByRole("textbox", { name: "关于 Markdown", exact: true }).fill("关于的真实保存内容\n\n**不是示例替代存储**");
    await expect(preview.locator(".settings-about-preview strong")).toHaveText("不是示例替代存储");
    await page.getByRole("button", { name: "保存设置", exact: true }).click();
    await expect(page.locator(".management-save-status")).toContainText("已保存");
    const updatedSettings = await (await context.request.get("/api/admin/settings")).json();
    const stale = await context.request.put("/api/admin/settings", { headers: { Origin: origin }, data: { expectedVersion: originalSettings.version, values: originalSettings.values } });
    expect(stale.status()).toBe(409);
    await reader.goto(`${origin}/about`);
    await expect(reader.locator(".brand-name")).toHaveText("Limpid.Ink 测试");
    await expect(reader.locator(".prose strong")).toHaveText("不是示例替代存储");
    expect((await reader.locator("meta[name=description]").getAttribute("content"))).toBe(updatedSettings.values.description);
    // Restore defaults in the isolated test DB so legacy visual checks use the same brand.
    expect((await context.request.put("/api/admin/settings", { headers: { Origin: origin }, data: { expectedVersion: updatedSettings.version, values: originalSettings.values } })).status()).toBe(200);

    // Account page: changes need the current password; every change is reverted for later specs.
    const ownerEmail = process.env.E2E_ADMIN_EMAIL!, ownerPassword = process.env.E2E_ADMIN_PASSWORD!;
    expect((await anonymous.request.get(`${origin}/api/admin/account`)).status()).toBe(401);
    await page.goto("/admin/account");
    await expect(page.locator(".account-current")).toContainText(ownerEmail);
    const emailSection = page.locator("form", { has: page.getByRole("heading", { name: "登录邮箱" }) });
    await emailSection.getByRole("textbox", { name: "新邮箱", exact: true }).fill(`renamed-${suffix}@example.test`);
    await emailSection.getByLabel("当前密码", { exact: true }).fill("not-the-current-password");
    await emailSection.getByRole("button", { name: "修改邮箱", exact: true }).click();
    await expect(page.locator(".management-error")).toContainText("当前密码不正确");
    await emailSection.getByLabel("当前密码", { exact: true }).fill(ownerPassword);
    await emailSection.getByRole("button", { name: "修改邮箱", exact: true }).click();
    await expect(page.locator(".admin-notice")).toContainText(`登录邮箱已改为 renamed-${suffix}@example.test`);
    await expect(page.locator(".account-current")).toContainText(`renamed-${suffix}@example.test`);
    expect((await context.request.put("/api/admin/account", { headers: { Origin: origin }, data: { action: "email", email: ownerEmail, currentPassword: ownerPassword } })).status()).toBe(200);
    const passwordSection = page.locator("form", { has: page.getByRole("heading", { name: "密码", exact: true }) });
    const temporaryPassword = `temporary-${suffix}-password`;
    await passwordSection.getByLabel("当前密码", { exact: true }).fill(ownerPassword);
    await passwordSection.getByLabel("新密码", { exact: true }).fill(temporaryPassword);
    await passwordSection.getByLabel("再次输入新密码", { exact: true }).fill(`${temporaryPassword}-typo`);
    // The rules tick as they are met.
    await expect(passwordSection.locator(".checklist li").first()).toHaveAttribute("data-ok", "true");
    await expect(passwordSection.locator(".checklist li").nth(1)).not.toHaveAttribute("data-ok");
    await passwordSection.getByRole("button", { name: "修改密码", exact: true }).click();
    await expect(passwordSection.locator(".form-error")).toHaveText("两次输入的新密码不一致。");
    await passwordSection.getByLabel("再次输入新密码", { exact: true }).fill(temporaryPassword);
    await passwordSection.getByRole("button", { name: "修改密码", exact: true }).click();
    await expect(page.locator(".admin-notice")).toContainText("密码已修改");
    expect((await context.request.get("/api/admin/session")).status()).toBe(200);
    expect((await context.request.put("/api/admin/account", { headers: { Origin: origin }, data: { action: "password", password: ownerPassword, currentPassword: temporaryPassword } })).status()).toBe(200);

    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 850 });
      for (const route of ["/admin/moments", "/admin/taxonomy", "/admin/settings", "/admin/account"]) {
        await page.goto(route);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
      }
      await reader.setViewportSize({ width, height: 850 });
      await reader.goto(filtered);
      await expect(reader.locator(".archive-summary")).toContainText("1 /");
      expect(await reader.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
      await reader.screenshot({ path: path.resolve(".test-data", `archive-interactive-${width}.png`), fullPage: true });
    }
    expect(faults).toEqual([]);
  } finally { await anonymous.close(); }
});
