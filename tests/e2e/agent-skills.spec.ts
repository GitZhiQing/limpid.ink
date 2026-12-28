import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { createArticle, origin, publishArticle, sameOrigin, session } from "./support";

test("Agent Skills：开启即生效，创建一次性密钥、安装提示词和带鉴权的只读接口", async ({ page, context, request }) => {
  await session(context);
  const suffix = randomUUID().replaceAll("-", "").slice(0, 8);
  const token = `agentread${suffix}`;
  const keyName = `测试密钥 ${suffix}`;
  const article = await createArticle(context.request, { title: `Agent 读取 ${token}`, slug: `agent-read-${suffix}`, markdown: `# 公开标题\n\n${token} 的公开正文。` });
  const published = await publishArticle(context.request, article);
  const draft = await createArticle(context.request, { title: `草稿 ${token}`, slug: `agent-draft-${suffix}`, markdown: `${token} 只在草稿里。` });
  const publicId = randomUUID(), privateId = randomUUID();
  const publicMoment = await context.request.post("/api/admin/moments", { headers: sameOrigin, data: { id: publicId, text: `公开小记 ${token}`, visibility: "public" } });
  expect(publicMoment.status()).toBe(201);
  const privateMoment = await context.request.post("/api/admin/moments", { headers: sameOrigin, data: { id: privateId, text: `私密小记 ${token}`, visibility: "private" } });
  expect(privateMoment.status()).toBe(201);
  const publicMomentData = await publicMoment.json(), privateMomentData = await privateMoment.json();

  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
  await page.goto("/admin/settings/site");
  await expect(page.locator(".settings-form").getByRole("heading", { level: 2 })).toHaveText(["基本信息", "Agent Skills", "首页", "数据管理"]);
  const toggle = page.getByRole("switch", { name: "允许 Agent 访问" });
  await expect(page.getByRole("button", { name: "保存", exact: true })).toHaveCount(0);
  await expect(toggle).not.toBeChecked();
  await expect(page.locator(".agent-access")).toHaveCount(0);
  await toggle.check();
  await expect(page.locator(".agent-access")).toBeVisible();
  await expect(page.locator(".agent-prompt")).toContainText("先向我要一份 Agent Skills 密钥");

  // An older Settings client does not know the new field. Omitting it keeps the saved choice.
  const current = await (await context.request.get("/api/admin/settings")).json();
  const { agentSkills: _enabled, ...legacyValues } = current.values;
  const legacy = await context.request.put("/api/admin/settings", { headers: sameOrigin, data: { values: legacyValues, expectedVersion: current.version } });
  expect(legacy.status()).toBe(200);
  expect((await legacy.json()).values.agentSkills).toBe(true);

  expect((await request.get("/api/agent?view=site")).status()).toBe(401);

  await page.getByLabel("密钥名称").fill(keyName);
  await page.getByRole("button", { name: "创建密钥", exact: true }).click();
  const secret = (await page.locator(".agent-secret").textContent())!.trim();
  expect(secret).toMatch(/^lk_agent_[A-Za-z0-9_-]+$/);
  await expect(page.locator(".agent-new-key")).toContainText("只显示这一次");
  await expect(page.getByLabel("密钥名称")).toHaveCount(0);
  await page.getByRole("button", { name: "复制密钥", exact: true }).click();
  await expect(page.getByRole("button", { name: "已复制", exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(secret);
  await page.getByRole("button", { name: "我已保存", exact: true }).click();
  await expect(page.getByLabel("密钥名称")).toBeVisible();

  await page.getByRole("button", { name: "复制安装提示词", exact: true }).click();
  await expect(page.getByRole("button", { name: "已复制", exact: true })).toBeVisible();
  const prompt = await page.evaluate(() => navigator.clipboard.readText());
  expect(prompt).toContain(`${origin}/api/agent?view=skill`);
  expect(prompt).toContain("Authorization: Bearer");
  expect(prompt).not.toContain(secret);

  const authorization = { Authorization: `Bearer ${secret}` };
  const denied = await request.get("/api/agent?view=site");
  expect(denied.status()).toBe(401);
  expect(denied.headers()["www-authenticate"]).toContain("Bearer");
  expect(denied.headers()["cache-control"]).toBe("no-store");
  expect(denied.headers()["access-control-allow-origin"]).toBe("*");
  expect((await request.get("/api/agent?view=site", { headers: { Authorization: "Bearer lk_agent_wrong" } })).status()).toBe(401);

  const skillResponse = await request.get("/api/agent?view=skill", { headers: authorization });
  expect(skillResponse.status()).toBe(200);
  expect(skillResponse.headers()["content-type"]).toContain("text/markdown");
  expect(skillResponse.headers()["cache-control"]).toBe("no-store");
  const skill = await skillResponse.text();
  expect(skill).toContain(`基础地址：${origin}/api/agent`);
  expect(skill).toContain("Authorization: Bearer <密钥>");
  expect(skill).not.toContain(secret);

  const site = await (await request.get("/api/agent", { headers: authorization })).json();
  expect(site.site.url).toBe(origin);
  expect(typeof site.about.markdown).toBe("string");
  expect(Array.isArray(site.categories)).toBe(true);
  expect(JSON.stringify(site)).not.toContain(secret);

  const search = await (await request.get(`/api/agent?view=posts&q=${encodeURIComponent(token)}`, { headers: authorization })).json();
  expect(search.total).toBe(1);
  expect(search.items).toHaveLength(1);
  expect(search.items[0].slug).toBe(published.slug);
  expect(search.items[0].url).toBe(`${origin}/posts/${published.slug}`);
  expect(search.items[0]).not.toHaveProperty("markdown");
  expect(search.items.some((item: { title: string }) => item.title === draft.draft.title)).toBe(false);

  const post = await (await request.get(`/api/agent?view=post&slug=${published.slug}`, { headers: authorization })).json();
  expect(post).toMatchObject({ slug: published.slug, url: `${origin}/posts/${published.slug}` });
  expect(post.markdown).toContain(`${token} 的公开正文。`);
  expect(post.markdown).not.toContain("只在草稿里");

  const moments = await (await request.get("/api/agent?view=moments&limit=20", { headers: authorization })).json();
  expect(moments.items.find((item: { id: string }) => item.id === publicId)?.text).toBe(`公开小记 ${token}`);
  expect(moments.items.some((item: { id: string }) => item.id === privateId)).toBe(false);
  expect(moments.items.find((item: { id: string }) => item.id === publicId)?.url).toBe(`${origin}/moments/${publicId}`);
  // Leave the public timeline as this spec found it: other specs own the only visible moment they make.
  for (const moment of [publicMomentData, privateMomentData]) {
    expect((await context.request.delete(`/api/admin/moments/${moment.id}`, { headers: sameOrigin, data: { expectedVersion: moment.version } })).status()).toBe(200);
  }

  const preflight = await request.fetch("/api/agent", { method: "OPTIONS", headers: { Origin: origin, "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "Authorization" } });
  expect(preflight.status()).toBe(204);
  expect(preflight.headers()["access-control-allow-headers"]).toContain("Authorization");
  expect((await request.post("/api/agent?view=site", { headers: authorization, data: {} })).status()).toBe(405);

  await page.reload();
  await expect(page.locator(".agent-access")).toBeVisible();
  await expect(page.locator(".agent-secret")).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(secret);
  const keyRow = page.locator(".agent-key-list li").filter({ hasText: keyName });
  await expect(keyRow).toBeVisible();
  await expect(keyRow).toContainText("lk_agent_");

  // Closing pauses every key without deleting it; opening restores access. Revoking a key is permanent.
  await toggle.uncheck();
  await expect(page.locator(".agent-access")).toContainText("接口和安装提示词当前不可用");
  await expect(page.locator(".agent-prompt")).toHaveCount(0);
  expect((await request.get("/api/agent?view=site", { headers: authorization })).status()).toBe(404);

  await toggle.check();
  await expect(page.locator(".agent-prompt")).toBeVisible();
  expect((await request.get("/api/agent?view=site", { headers: authorization })).status()).toBe(200);

  await keyRow.getByRole("button", { name: `撤销密钥 ${keyName}` }).click();
  await expect(page.getByRole("dialog")).toContainText("会立即失效");
  await page.getByRole("button", { name: "确认撤销", exact: true }).click();
  await expect(keyRow).toHaveCount(0);
  expect((await request.get("/api/agent?view=site", { headers: authorization })).status()).toBe(401);

  await toggle.uncheck();
  await expect.poll(async () => (await request.get("/api/agent?view=site", { headers: authorization })).status()).toBe(404);
});
