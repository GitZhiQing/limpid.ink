import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { origin, owner } from "./support";
import { artifact } from "../support/scratch";
import { auditFocus } from "./control-audit";

test("真实内容管理：设置、分类标签、小记与归档历史恢复", async ({ page, context, browser }) => {
  const faults: string[] = [];
  page.on("pageerror", error => faults.push(error.message));
  expect((await context.request.post("/api/auth/sign-in/email", { headers: { Origin: origin }, data: { email: owner.email, password: owner.password } })).status()).toBe(200);
  const suffix = randomUUID().slice(0, 8);
  const anonymous = await browser.newContext();
  try {
    const reader = await anonymous.newPage();
    expect((await anonymous.request.get(`${origin}/api/admin/settings`)).status()).toBe(401);
    expect((await anonymous.request.post(`${origin}/api/admin/moments`, { headers: { Origin: origin }, data: { id: randomUUID(), text: "不应写入" } })).status()).toBe(401);
    // Category management lives on its own page, not in the primary navigation.
    await page.goto("/admin/categories");
    const directory = page.getByLabel("分类目录");
    await page.getByRole("button", { name: "新建分类" }).click();
    await auditFocus(page, "目录新建分类", page.locator(".lk-taxonomy-new-category"));
    await directory.getByRole("textbox", { name: "新分类名称" }).fill("随笔管理测试");
    await directory.getByRole("textbox", { name: "新分类网址名" }).fill(`essay-${suffix}`);
    await directory.getByRole("textbox", { name: "新分类网址名" }).press("Enter");
    const category = (await (await context.request.get("/api/admin/taxonomy")).json()).categories.find((item: { slug: string }) => item.slug === `essay-${suffix}`);
    const categoryRow = () => directory.locator(`[data-category="${category.id}"]`);
    await expect(categoryRow()).toContainText("随笔管理测试");
    const tagA = await (await context.request.post("/api/admin/taxonomy", { headers: { Origin: origin }, data: { kind: "tag", name: "文字测试", slug: `text-${suffix}` } })).json();
    const tagB = await (await context.request.post("/api/admin/taxonomy", { headers: { Origin: origin }, data: { kind: "tag", name: "排版测试", slug: `type-${suffix}` } })).json();
    const postIds: string[] = [];
    for (let number = 0; number < 3; number++) {
      let post = await (await context.request.post("/api/admin/posts", { headers: { Origin: origin }, data: {} })).json();
      post = await (await context.request.put(`/api/admin/posts/${post.id}/draft`, { headers: { Origin: origin }, data: { expectedVersion: post.version, draft: { title: `归档历史验证 ${suffix} ${number}`, slug: `history-${suffix}-${number}`, markdown: `${number === 0 ? "特定关键词" : "其他关键词"}\n\n真实SQLite写入文章。`, categoryId: category.id, tagIds: number === 0 ? [tagA.id, tagB.id] : [tagA.id], pinned: false, publishedAt: null } } })).json();
      expect((await context.request.post(`/api/admin/posts/${post.id}/publish`, { headers: { Origin: origin }, data: { expectedVersion: post.version, revisionId: post.draft.id } })).status()).toBe(200);
      postIds.push(post.id);
    }
    // A category in use cannot be deleted.
    expect((await context.request.delete(`/api/admin/taxonomy/${category.id}`, { headers: { Origin: origin }, data: { kind: "category" } })).status()).toBe(409);
    // Clicking a name renames in place; the address stays; the toast offers undo.
    await page.reload();
    await categoryRow().getByRole("button", { name: "随笔管理测试", exact: true }).click();
    await directory.getByRole("textbox", { name: "分类名称" }).fill("随笔新名称");
    await directory.getByRole("textbox", { name: "分类名称" }).press("Enter");
    await expect(page.locator(".lk-toast")).toContainText("已改名为“随笔新名称”");
    await expect(categoryRow()).toContainText("随笔新名称");
    await expect(categoryRow().locator(".lk-num").first()).toHaveText("3");
    const renamed = (await (await context.request.get("/api/admin/taxonomy?full=1")).json()).categories.find((item: { id: string }) => item.id === category.id);
    expect(renamed.slug).toBe(`essay-${suffix}`); expect(renamed.name).toBe("随笔新名称");
    // The ⋯ menu says why it cannot be deleted.
    await categoryRow().hover();
    await categoryRow().getByRole("button", { name: "分类“随笔新名称”的操作", exact: true }).click();
    await expect(page.getByRole("menuitem", { name: /^删除（3 篇在用）/ })).toHaveAttribute("data-disabled", "");
    await page.keyboard.press("Escape");
    // The old combined page leads to the tag table, which lists the tags with their counts.
    await page.goto("/admin/taxonomy");
    await expect(page).toHaveURL(/\/admin\/tags$/);
    const tagRow = page.locator(`tr[data-item="tag:${tagA.id}"]`);
    await expect(tagRow).toContainText("文字测试"); await expect(tagRow).toContainText("3");

    await reader.goto(`${origin}/archive?category=essay-${suffix}`);
    await expect(reader.locator("#archive-list .post-row")).toHaveCount(3);
    // Time, category, order and tag filters start collapsed; the count and action buttons share the toolbar row.
    const filterToggle = reader.getByRole("button", { name: "筛选", exact: true });
    await expect(filterToggle).toHaveAttribute("aria-expanded", "false");
    await expect(reader.locator("#archive-panel")).toHaveCount(0);
    await expect(reader.locator(".archive-more")).toHaveCount(0);
    await expect(reader.locator(".post-year").first()).toHaveText(/^\d{4} \(\d+\)$/);
    await expect(reader.getByRole("button", { name: "清除筛选", exact: true })).toBeVisible();
    await expect(reader.getByRole("searchbox")).toBeVisible();
    const closedToggle = (await filterToggle.boundingBox())!;
    await filterToggle.click();
    await expect(filterToggle).toHaveAttribute("aria-expanded", "true");
    await expect(reader.locator("#archive-panel select[name=order]")).toBeVisible();
    const openToggle = (await filterToggle.boundingBox())!;
    expect(Math.abs(openToggle.y - closedToggle.y)).toBeLessThanOrEqual(0.5);
    await expect(reader.locator('#archive-panel .archive-filters label').filter({ hasText: "排序" })).toHaveCount(1);
    await expect(reader.locator('#archive-panel .archive-filters label').filter({ hasText: "发布时间排序" })).toHaveCount(0);
    await expect(reader.locator("#archive-panel .archive-tags legend")).toHaveText("标签");
    expect(await reader.locator("#archive-panel select[name=order] option").allTextContents()).toEqual(["从新到旧", "从旧到新"]);
    await reader.getByRole("button", { name: "文字测试", exact: true }).click();
    await reader.getByRole("button", { name: "排版测试", exact: true }).click();
    await expect(reader.locator("#archive-list .post-row")).toHaveCount(1);
    await expect(reader.locator(".post-year")).toHaveText(/^\d{4} \(1\)$/);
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
    await reader.setViewportSize({ width: 390, height: 240 });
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
    await expect(filterToggle).toHaveAttribute("aria-expanded", "false");
    await filterToggle.click();
    await expect(reader.getByRole("button", { name: "排版测试", exact: true })).toHaveAttribute("aria-pressed", "true");
    await reader.goto(`${origin}/archive?category=unrecorded-${suffix}`);
    await expect(reader.locator("#archive-list .post-row")).toHaveCount(0);
    await expect(reader.locator(".post-year")).toHaveCount(0);
    await reader.getByRole("button", { name: "清除筛选", exact: true }).click();
    await expect(reader).toHaveURL(`${origin}/archive`);
    await expect(reader.locator(".post-year").first()).toHaveText(/^\d{4} \(\d+\)$/);
    await expect(reader.getByRole("button", { name: "清除筛选", exact: true })).toHaveCount(0);
    await expect(filterToggle).toHaveAttribute("aria-expanded", "false");
    await filterToggle.click();
    await reader.locator("#archive-panel select[name=order]").selectOption("asc");
    await expect(reader.locator(".post-year").first()).toHaveText(/^\d{4} \(\d+\)$/);
    await expect(reader.getByRole("button", { name: "清除筛选", exact: true })).toBeVisible();
    await reader.locator("#archive-panel select[name=order]").selectOption("desc");
    await expect(reader.getByRole("button", { name: "清除筛选", exact: true })).toHaveCount(0);
    await filterToggle.click();
    // A failed read does not show stale totals for the new URL. Retry fetches the real database.
    await reader.route("**/api/posts?**", route => route.abort("failed"));
    await reader.getByRole("searchbox").fill(`request-failed-${suffix}`);
    await expect(reader.getByRole("alert")).toBeVisible();
    await expect(reader.locator(".archive-summary")).toContainText("读取失败");
    await reader.unroute("**/api/posts?**");
    await reader.getByRole("button", { name: "重试", exact: true }).click();
    await expect(reader.locator(".archive-summary")).toHaveCount(0);
    await expect(reader.locator("#archive-list .post-row")).toHaveCount(0);

    // Moments: type and Ctrl/⌘ Enter posts at once; an edit in place that fails keeps the text and
    // changes nothing public; "仅自己可见" takes it off the public timeline.
    await page.goto("/admin/moments");
    const box = page.getByRole("textbox", { name: "小记文字", exact: true }).first();
    await expect(box).toBeFocused();
    await box.fill(`小记公开验证 ${suffix}`);
    await box.press("ControlOrMeta+Enter");
    await expect(page.locator(".lk-toast")).toContainText("已发出");
    await expect(box).toHaveValue("");
    const moment = (await (await context.request.get("/api/admin/moments")).json()).items.find((item: { text: string }) => item.text === `小记公开验证 ${suffix}`);
    await reader.goto(`${origin}/moments`);
    await expect(reader.locator(".moment")).toContainText(`小记公开验证 ${suffix}`);
    const item = page.locator(`#moment-${moment.id}`);
    await item.hover();
    await item.getByRole("button", { name: "编辑", exact: true }).click();
    const editor = item.getByRole("textbox", { name: "小记文字", exact: true });
    await editor.fill("改了一半的文字");
    await page.route(`**/api/admin/moments/${moment.id}`, route => route.abort("failed"));
    await item.getByRole("button", { name: "保存", exact: true }).click();
    await expect(page.locator(".lk-toast")).toContainText("无法连接服务器");
    await expect(editor).toHaveValue("改了一半的文字");
    expect((await (await context.request.get(`/api/admin/moments/${moment.id}`)).json()).text).toBe(`小记公开验证 ${suffix}`);
    await page.unroute(`**/api/admin/moments/${moment.id}`);
    await editor.press("Escape");
    await expect(item.locator(".lk-moment-body")).toContainText(`小记公开验证 ${suffix}`);
    await reader.reload();
    await expect(reader.locator(".moment")).not.toContainText("改了一半");
    await item.hover();
    await item.getByRole("button", { name: /的小记的操作$/ }).click();
    await page.getByRole("menuitem", { name: "设为仅自己可见" }).click();
    await expect(page.locator(".lk-toast")).toContainText("已设为仅自己可见");
    await expect(item).toContainText("仅自己可见");
    await reader.reload(); await expect(reader.locator(".moment")).toHaveCount(0);
    expect((await anonymous.request.get(`${origin}/moments/${moment.id}`)).status()).toBe(404);
    // Populate only the isolated SQLite test DB; real same-time ordering is tested at service level.
    const feedIds: string[] = [];
    for (let index = 0; index < 14; index++) {
      const created = await (await context.request.post("/api/admin/moments", { headers: { Origin: origin }, data: { id: randomUUID(), text: `信息流条目 ${index}。${"短文字与留白。".repeat(24)}` } })).json();
      expect(created.visibility).toBe("public");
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
      await expect(staticPage.locator(".archive-more select[name=order]")).toBeHidden();
      await staticPage.locator(".archive-more > summary").click();
      await expect(staticPage.locator(".archive-more select[name=order]")).toBeVisible();
      await expect(staticPage.getByRole("button", { name: "应用筛选", exact: true })).toBeVisible();
    } finally { await noJS.close(); }

    const originalSettings = await (await context.request.get("/api/admin/settings")).json();
    // Settings is one page with a sticky directory; account and backups are sections inside it.
    await page.goto("/admin/settings");
    await expect(page).toHaveURL(/\/admin\/settings$/);
    await expect(page.locator(".lk-settings-nav")).toHaveCount(0);
    await expect(page.locator(".lk-rail").getByRole("link", { name: "账号与安全" })).toHaveCount(0);
    await expect(page.locator(".lk-rail-bottom").getByRole("link", { name: "设置" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("navigation", { name: "设置目录" }).getByRole("link", { name: "站点" })).toHaveAttribute("aria-current", "location");
    await expect(page.locator(".settings-form").getByRole("heading", { level: 2 })).toHaveText(["站点", "写作与首页", "Agent Skills", "备份与导出", "账号与安全"]);
    await expect(page.locator("#settings-aboutMarkdown")).toHaveCount(0);
    await expect(page.locator(".save-bar, .management-save-status")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "保存", exact: true })).toHaveCount(0);
    await page.getByRole("textbox", { name: "站名", exact: true }).fill("Limpid.Ink 测试");
    await expect(page.locator(".lk-toast")).toContainText("设置已保存");
    expect((await (await context.request.get("/api/admin/settings")).json()).values.title).toBe("Limpid.Ink 测试");
    // Writing and home settings share the second section; every pinned article goes on the home page.
    await page.getByRole("navigation", { name: "设置目录" }).getByRole("link", { name: "写作与首页" }).click();
    await expect(page).toHaveURL(/\/admin\/settings#settings-writing$/);
    const strict = page.locator("#writing").getByRole("switch", { name: "严格换行", exact: true });
    await expect(strict).toBeVisible();
    await expect(strict).not.toBeChecked();
    await expect(strict).toHaveAccessibleDescription(/单个换行视为空格/);
    await expect(page.locator(".mini-home, .home-sentence, .settings-about-preview")).toHaveCount(0);
    await expect(page.getByRole("spinbutton")).toHaveCount(1);
    const count = page.getByRole("spinbutton", { name: "文章数量", exact: true });
    const originalCount = (await (await context.request.get("/api/admin/settings")).json()).values.homeRecentCount;
    await count.fill("0");
    await expect(page.locator("#settings-homeRecentCount-error")).toHaveText("文章数量应为 1 到 30 的整数。");
    await count.fill(String(originalCount)); await count.blur();
    await expect(page.locator("#settings-homeRecentCount-error")).toHaveCount(0);
    await expect.poll(async () => (await (await context.request.get("/api/admin/settings")).json()).values.homeRecentCount).toBe(originalCount);
    // The old addresses of the home and about pages lead to their sections.
    await page.goto("/admin/settings/home");
    await expect(page).toHaveURL(/\/admin\/settings#home$/);
    await page.goto("/admin/settings/about");
    await expect(page).toHaveURL(/\/admin\/posts\/about$/);
    await expect(page.locator(".lk-about-title")).toHaveText("关于");
    await page.getByRole("button", { name: "编辑", exact: true }).click();
    await page.locator(".cm-content").click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.insertText("关于的真实保存内容\n\n**不是示例替代存储**");
    await page.getByRole("button", { name: "更新公开版", exact: true }).click();
    await expect(page.getByRole("button", { name: "已发布", exact: true })).toBeDisabled();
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
    const ownerEmail = owner.email, ownerPassword = owner.password;
    expect((await anonymous.request.get(`${origin}/api/admin/account`)).status()).toBe(401);
    await page.goto("/admin/account");
    await expect(page).toHaveURL(/\/admin\/settings#settings-account$/);
    await expect(page.locator(".account-current")).toContainText(ownerEmail);
    // The signed-in devices are part of the account page.
    await expect(page.locator("#sessions").getByRole("heading", { name: "登录设备", level: 3 })).toBeVisible();
    await expect(page.locator(".session-table")).toContainText("当前设备");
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
      for (const route of ["/admin/moments", "/admin/tags", "/admin/media", "/admin/settings/site", "/admin/settings/account"]) {
        await page.goto(route);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
      }
      await reader.setViewportSize({ width, height: 850 });
      await reader.goto(filtered);
      await expect(reader.locator(".post-year")).toHaveText(/^\d{4} \(1\)$/);
      expect(await reader.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
      await reader.screenshot({ path: artifact(`archive-interactive-${width}.png`), fullPage: true });
    }
    expect(faults).toEqual([]);
  } finally { await anonymous.close(); }
});
