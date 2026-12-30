import { expect, test } from "@playwright/test";
import { session, sameOrigin } from "./support";

test("设置自动保存：停顿和失焦保存，网络失败可重试，其他窗口写入后重新加载", async ({ page, context }) => {
  await session(context);
  const settings = async () => (await (await context.request.get("/api/admin/settings")).json()) as { version: number; values: Record<string, unknown> & { title: string; description: string } };
  const original = await settings();
  try {
    await page.goto("/admin/settings/site");
    const title = page.getByRole("textbox", { name: "站名", exact: true });
    const description = page.getByRole("textbox", { name: "站点描述", exact: true });
    const status = page.locator(".settings-save-state");
    await expect(page.getByRole("button", { name: "保存", exact: true })).toHaveCount(0);

    // A pause is enough; blur sends immediately without a save button.
    await title.fill("自动保存测试");
    await expect(status).toHaveText("已保存");
    expect((await settings()).values.title).toBe("自动保存测试");
    await title.fill("失焦保存测试");
    await title.blur();
    await expect(status).toHaveText("已保存");
    expect((await settings()).values.title).toBe("失焦保存测试");

    // A failed save keeps the edit queued, and retrying does not need retyping.
    await page.route("**/api/admin/settings", route => route.request().method() === "PUT"
      ? route.fulfill({ status: 503, json: { error: { message: "暂时无法保存" } } }) : route.continue());
    await title.fill("等待重试的标题");
    await title.blur();
    await expect(page.locator(".settings-save-error")).toContainText("暂时无法保存");
    await expect(status).toHaveText("有设置未保存");
    await page.unroute("**/api/admin/settings");
    await page.locator(".settings-save-error").getByRole("button", { name: "重试", exact: true }).click();
    await expect(status).toHaveText("已保存");
    expect((await settings()).values.title).toBe("等待重试的标题");

    // Saving from another window wins the version check; this page offers a reload instead of overwriting.
    const current = await settings();
    expect((await context.request.put("/api/admin/settings", { headers: sameOrigin, data: { expectedVersion: current.version, values: { description: "另一个窗口写入" } } })).status()).toBe(200);
    await title.fill("本地冲突修改");
    await title.blur();
    await expect(page.locator(".settings-save-error")).toContainText("另一个窗口更新");
    await expect(status).toHaveText("有设置未保存");
    await page.locator(".settings-save-error").getByRole("button", { name: "重新加载", exact: true }).click();
    await expect(status).toHaveText("改动会自动保存");
    await expect(page.locator(".settings-save-error")).toHaveCount(0);
    await expect(title).toHaveValue("等待重试的标题");
    await expect(description).toHaveValue("另一个窗口写入");

    // Switching tabs sends a pending text change first, so the next section is not opened with a stale version.
    await title.fill("切换页签前保存");
    await page.getByRole("navigation", { name: "设置分段" }).getByRole("link", { name: "写作与首页" }).click();
    await expect(page).toHaveURL(/\/admin\/settings\/writing$/);
    await expect.poll(async () => (await settings()).values.title).toBe("切换页签前保存");
  } finally {
    const latest = await settings();
    expect((await context.request.put("/api/admin/settings", { headers: sameOrigin, data: { expectedVersion: latest.version, values: original.values } })).status()).toBe(200);
  }
});
