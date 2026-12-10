import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

test("健康检查报告版本，且无需登录", async ({ request }) => {
  const health = await request.get("/api/health");
  expect(health.status()).toBe(200);
  expect(health.headers()["cache-control"]).toContain("no-store");
  // Local runs have no baked-in commit; the image sets LIMPID_REVISION at build time.
  expect(await health.json()).toEqual({ status: "ok", version: JSON.parse(readFileSync("package.json", "utf8")).version, revision: null });
});
