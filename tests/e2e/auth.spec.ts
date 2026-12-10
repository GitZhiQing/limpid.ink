import { expect, test } from "@playwright/test";
import path from "node:path";

const origin = "http://127.0.0.1:3100";
test("HTTP 管理员登录、权限、来源检查和退出", async ({ request }) => {
  const anonymous = await request.get("/api/admin/session");
  expect(anonymous.status()).toBe(401);
  expect(anonymous.headers()["cache-control"]).toContain("no-store");
  const protectedPage = await request.get("/admin/posts", { maxRedirects: 0 });
  expect(protectedPage.status()).toBe(307);
  expect(protectedPage.headers().location).toBe("/admin/login");
  // The owner already exists: the first-start account page is closed and cannot create another owner.
  const setupPage = await request.get("/admin/setup", { maxRedirects: 0 });
  expect(setupPage.status()).toBe(307);
  expect(setupPage.headers().location).toBe("/admin/login");
  const secondOwner = await request.post("/api/admin/setup", { headers: { Origin: origin }, data: { email: "other@example.test", password: process.env.E2E_ADMIN_PASSWORD } });
  expect(secondOwner.status()).toBe(409);
  expect((await request.post("/api/admin/setup", { headers: { Origin: "https://evil.example" }, data: { email: "other@example.test", password: process.env.E2E_ADMIN_PASSWORD } })).status()).toBe(403);
  const blocked = await request.post("/api/auth/sign-in/email", { headers: { Origin: "https://evil.example" }, data: { email: process.env.E2E_ADMIN_EMAIL, password: process.env.E2E_ADMIN_PASSWORD } });
  expect(blocked.status()).toBe(403);
  const signup = await request.post("/api/auth/sign-up/email", { headers: { Origin: origin }, data: { email: "other@example.test", password: process.env.E2E_ADMIN_PASSWORD, name: "Other" } });
  expect(signup.status()).toBe(403);
  const invalid = await request.post("/api/auth/sign-in/email", { headers: { Origin: origin }, data: { email: process.env.E2E_ADMIN_EMAIL, password: "not-the-owner-password" } });
  expect(invalid.status()).toBe(401);
  const login = await request.post("/api/auth/sign-in/email", { headers: { Origin: origin }, data: { email: process.env.E2E_ADMIN_EMAIL, password: process.env.E2E_ADMIN_PASSWORD } });
  expect(login.status()).toBe(200);
  const identity = await request.get("/api/admin/session");
  expect(identity.status()).toBe(200);
  expect((await identity.json()).user.id).toBeTruthy();
  const logout = await request.post("/api/auth/sign-out", { headers: { Origin: origin }, data: {} });
  expect(logout.status()).toBe(200);
  expect((await request.get("/api/admin/session")).status()).toBe(401);
});

test("精简登录页排版、聚焦尺寸、按需帮助与键盘登录", async ({ page, context }) => {
  const faults: string[] = [];
  page.on("pageerror", error => faults.push(error.message));
  for (const [width, height] of [[1280, 900], [390, 844], [320, 568]]) {
    await page.setViewportSize({ width, height });
    await page.goto("/admin/login");
    await expect(page.locator(".login-help")).toHaveJSProperty("open", false);
    await expect(page.locator(".login-frame")).not.toContainText("仅博主可登录");
    await expect(page.locator(".login-help p")).not.toBeVisible();
    await expect(page.getByRole("button", { name: "登录", exact: true })).toBeEnabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    const email = page.getByRole("textbox", { name: "邮箱", exact: true });
    const geometry = await email.boundingBox();
    await email.focus();
    expect(await email.boundingBox()).toEqual(geometry);
    // Shared control scale: 36px / 14px on desktop, 44px touch targets with 16px text (no iOS zoom) on narrow screens.
    const narrow = width <= 640;
    expect(await email.evaluate(element => getComputedStyle(element).fontSize)).toBe(narrow ? "16px" : "14px");
    expect(Math.round(geometry!.height)).toBe(narrow ? 44 : 36);
    const submit = await page.getByRole("button", { name: "登录", exact: true }).boundingBox();
    expect(Math.round(submit!.height)).toBe(Math.round(geometry!.height));
    await page.locator(".login-title").click();
    await page.screenshot({ path: path.resolve(".test-data", `login-initialized-${width}.png`) });
  }
  await page.getByText("登录帮助", { exact: true }).click();
  await expect(page.locator(".login-help p")).toBeVisible();
  await expect(page.locator(".login-help code")).toHaveText("npm run admin:reset");
  await page.getByText("登录帮助", { exact: true }).click();
  const email = page.getByRole("textbox", { name: "邮箱", exact: true });
  const password = page.getByLabel("密码", { exact: true });
  await email.fill("not-an-email");
  await password.fill("not-submitted");
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page.locator("#login-email-error")).toHaveText("请输入有效的邮箱。");
  await expect(email).toHaveAttribute("aria-describedby", "login-email-error");
  await email.fill(process.env.E2E_ADMIN_EMAIL!);
  await password.fill(process.env.E2E_ADMIN_PASSWORD!);
  await email.focus();
  await page.keyboard.press("Tab");
  await expect(password).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "登录", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/admin\/posts$/);
  expect((await context.request.get("/api/admin/session")).status()).toBe(200);
  expect(faults).toEqual([]);
});
