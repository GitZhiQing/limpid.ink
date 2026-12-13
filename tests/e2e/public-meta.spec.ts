import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { origin } from "./support";

test("默认允许收录、健康检查报告版本，且无需登录", async ({ request, page }) => {
  const robots = await (await request.get("/robots.txt")).text();
  expect(robots).toContain("Disallow: /admin");
  expect(robots).toContain(`Sitemap: ${origin}/sitemap.xml`);
  await page.goto("/");
  await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
  await page.goto("/archive?q=anything");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex, follow");
  const health = await request.get("/api/health");
  expect(health.status()).toBe(200);
  expect(health.headers()["cache-control"]).toContain("no-store");
  // Local runs have no baked-in commit; the image sets LIMPID_REVISION at build time.
  expect(await health.json()).toEqual({ status: "ok", version: JSON.parse(readFileSync("package.json", "utf8")).version, revision: null });
});
