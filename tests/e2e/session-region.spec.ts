import { expect, test } from "@playwright/test";
import { session } from "./support";
import { artifact } from "../support/scratch";

test("账号页：属地紧邻 IP，长 IPv6 在窄屏换行，数据来源可见", async ({ page, context, request }) => {
  const endpoint = "/api/admin/maintenance?view=sessions";
  expect((await request.get(endpoint)).status()).toBe(401);
  await session(context);
  const response = await context.request.get(endpoint);
  expect(response.status()).toBe(200);
  const list = await response.json();
  const current = list.items.find((item: { current: boolean }) => item.current);
  expect(current).toHaveProperty("ipRegion");
  const ip = "2001:0db8:0000:0000:0000:0000:0000:0001";
  // Make the UI test independent of the host's optional database and network.
  await page.route("**/api/admin/maintenance?view=sessions", route => route.fulfill({ json: {
    ...list, total: 1, items: [{ ...current, userAgent: "Windows Chrome/100", ipAddress: ip, ipRegion: { source: "dbip", label: "四川 · 成都" } }]
  } }));
  await page.goto("/admin/settings/account#sessions");
  const devices = page.locator("#sessions");
  await expect(devices.locator(".session-region")).toContainText("四川 · 成都");
  await expect(devices.locator(".session-ip")).toHaveText(ip);
  await expect(devices.getByRole("link", { name: "DB-IP" })).toHaveAttribute("href", "https://db-ip.com/");
  await expect(devices.getByRole("button", { name: "让其他设备全部退出" })).toHaveCount(0);
  await expect(devices.getByRole("group", { name: "登录设备" })).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  for (const width of [1280, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    const narrow = width <= 640;
    const [left, right] = await page.locator(".account-forms form").evaluateAll(forms => forms.map(form => form.getBoundingClientRect().top));
    expect(right === left).toBe(!narrow);
    await expect(devices.locator(".session-time-label").first()).toBeVisible({ visible: narrow });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    expect(await devices.locator(".session-device").evaluate(cell => cell.scrollWidth <= cell.clientWidth + 1)).toBe(true);
    if (width === 1280 || width === 320) await page.locator(".account-workspace").screenshot({ path: artifact(`account-layout-${width}.png`) });
  }
  const help = page.getByText("忘记密码？", { exact: true });
  await help.focus(); await page.keyboard.press("Enter");
  await expect(page.getByText("npm run admin:reset", { exact: true })).toBeVisible();
});

test("登录设备：读取失败可重试，多设备和过期记录按需展示操作", async ({ page, context }) => {
  await session(context);
  const endpoint = "/api/admin/maintenance?view=sessions";
  const { items } = await (await context.request.get(endpoint)).json();
  const current = items.find((item: { current: boolean }) => item.current);
  const other = { ...current, current: false, id: "another-device", userAgent: "iPhone Safari/605", ipAddress: "192.168.1.2", ipRegion: { label: "局域网", source: "local" } };
  let retry = false;
  await page.route("**/api/admin/maintenance?view=sessions", route => {
    if (!retry) { retry = true; return route.fulfill({ status: 503, json: { error: { message: "暂时无法加载" } } }); }
    return route.fulfill({ json: { currentId: current.id, total: 3, items: [other, { ...current, ipAddress: null, ipRegion: null }, { ...other, id: "older-device", expired: true }] } });
  });
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto("/admin/settings/account#sessions");
  const devices = page.locator("#sessions");
  await devices.getByRole("button", { name: "重试" }).click();
  const rows = devices.locator(".session-table-body .session-row");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("当前设备");
  await expect(devices.getByRole("button", { name: "让其他设备全部退出" })).toBeEnabled();
  await devices.getByRole("button", { name: /已过期/ }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("已过期");
  await expect(devices.getByRole("link", { name: "DB-IP" })).toHaveCount(0);
  expect(await devices.evaluate(section => section.scrollWidth <= section.clientWidth + 1)).toBe(true);
  await devices.getByRole("button", { name: /登录中/ }).click();
  await expect(rows).toHaveCount(2);
});

test("登录设备很多时只在表体内滚动，不撑高设置页", async ({ page, context }) => {
  await session(context);
  const endpoint = "/api/admin/maintenance?view=sessions";
  const { items } = await (await context.request.get(endpoint)).json();
  const current = items.find((item: { current: boolean }) => item.current);
  const many = Array.from({ length: 47 }, (_, index) => ({
    ...current, current: index === 0, id: `device-${index}`, userAgent: "Edge · Windows", ipAddress: "127.0.0.1", ipRegion: null
  }));
  await page.route("**/api/admin/maintenance?view=sessions", route => route.fulfill({ json: { currentId: current.id, total: many.length, items: many } }));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/admin/settings#settings-account");
  const body = page.locator(".session-table-body");
  await expect(body.locator(".session-row")).toHaveCount(47);
  expect(await body.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
  const heights = await page.evaluate(() => ({
    page: document.documentElement.scrollHeight,
    viewport: innerHeight,
    main: Math.round(document.getElementById("admin-main")!.getBoundingClientRect().height),
    scrolls: document.querySelector<HTMLElement>(".lk-main")!.scrollHeight > document.querySelector<HTMLElement>(".lk-main")!.clientHeight
  }));
  expect(heights.page).toBeLessThanOrEqual(heights.viewport);
  expect(heights.main).toBeLessThanOrEqual(heights.viewport);
  expect(heights.scrolls).toBe(true);
  await page.locator(".lk-main").evaluate(element => { element.scrollTop = element.scrollHeight; });
  expect(Math.abs(await page.locator(".lk-rail").evaluate(element => Math.round(element.getBoundingClientRect().top)))).toBeLessThanOrEqual(1);
});
