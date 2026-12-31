import { expect, test } from "@playwright/test";
import { session, sameOrigin } from "./support";

test("设置自动保存：停顿和失焦保存，网络失败可重试，其他窗口写入后重新加载", async ({ page, context }) => {
  await session(context);
  const settings = async () => (await (await context.request.get("/api/admin/settings")).json()) as { version: number; values: Record<string, unknown> & { title: string; description: string } };
  const original = await settings();
  try {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto("/admin/settings");
    // The title and table of contents are already on the sticky line, so scrolling the form does not
    // move them and following a link jumps without dragging the directory with the page.
    const side = page.locator(".lk-settings-side");
    const before = (await side.boundingBox())!;
    await page.locator("#settings-account-title").scrollIntoViewIfNeeded();
    expect(Math.abs((await side.boundingBox())!.y - before.y)).toBeLessThanOrEqual(1);
    const directory = page.getByRole("navigation", { name: "设置目录" });
    await directory.getByRole("link", { name: "账号与安全" }).click();
    await expect(page).toHaveURL(/\/admin\/settings#settings-account$/);
    await expect(directory.getByRole("link", { name: "账号与安全" })).toHaveAttribute("aria-current", "location");
    expect(Math.abs((await side.boundingBox())!.y - before.y)).toBeLessThanOrEqual(1);
    await page.locator(".lk-main").evaluate(element => { element.scrollTop = 0; });
    const title = page.getByRole("textbox", { name: "站名", exact: true });
    const description = page.getByRole("textbox", { name: "站点描述", exact: true });
    const toast = page.locator(".lk-toast");
    await expect(page.getByRole("button", { name: "保存", exact: true })).toHaveCount(0);

    // A pause is enough; blur sends immediately without a save button.
    await title.fill("自动保存测试");
    await expect(toast).toContainText("设置已保存");
    expect((await settings()).values.title).toBe("自动保存测试");
    await title.fill("失焦保存测试");
    await title.blur();
    await expect(toast).toContainText("设置已保存");
    expect((await settings()).values.title).toBe("失焦保存测试");

    // A failed save keeps the edit queued; the next change retries without retyping.
    await page.route("**/api/admin/settings", route => route.request().method() === "PUT"
      ? route.fulfill({ status: 503, json: { error: { message: "暂时无法保存" } } }) : route.continue());
    await title.fill("等待重试的标题");
    await title.blur();
    await expect(toast).toContainText("设置未保存：暂时无法保存");
    await page.unroute("**/api/admin/settings");
    await title.fill("等待重试的标题");
    await title.blur();
    await expect(toast).toContainText("设置已保存");
    expect((await settings()).values.title).toBe("等待重试的标题");

    // Saving from another window wins the version check; this page offers a reload instead of overwriting.
    const current = await settings();
    expect((await context.request.put("/api/admin/settings", { headers: sameOrigin, data: { expectedVersion: current.version, values: { description: "另一个窗口写入" } } })).status()).toBe(200);
    await title.fill("本地冲突修改");
    await title.blur();
    await expect(toast).toContainText("另一个窗口更新");
    await toast.getByRole("button", { name: "重新加载", exact: true }).click();
    await expect(toast).toHaveCount(0);
    await expect(title).toHaveValue("等待重试的标题");
    await expect(description).toHaveValue("另一个窗口写入");

    // Following the table of contents blurs the field, so the pending text change is sent before moving.
    await title.fill("切换目录前保存");
    await page.getByRole("navigation", { name: "设置目录" }).getByRole("link", { name: "写作与首页" }).click();
    await expect(page).toHaveURL(/\/admin\/settings#settings-writing$/);
    await expect.poll(async () => (await settings()).values.title).toBe("切换目录前保存");
  } finally {
    const latest = await settings();
    expect((await context.request.put("/api/admin/settings", { headers: sameOrigin, data: { expectedVersion: latest.version, values: original.values } })).status()).toBe(200);
  }
});
