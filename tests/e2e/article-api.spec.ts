import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";

const origin = "http://127.0.0.1:3100";
test("真实 HTTP 草稿、预览、发布、409、撤回与恢复", async ({ request, playwright }) => {
  const anonymous = await playwright.request.newContext({ baseURL: origin });
  try {
    expect((await anonymous.post("/api/admin/preview", { headers: { Origin: origin }, data: { markdown: "私人内容" } })).status()).toBe(401);
    const login = await request.post("/api/auth/sign-in/email", { headers: { Origin: origin }, data: { email: process.env.E2E_ADMIN_EMAIL, password: process.env.E2E_ADMIN_PASSWORD } });
    expect(login.status()).toBe(200);
    const created = await request.post("/api/admin/posts", { headers: { Origin: origin }, data: {} });
    expect(created.status()).toBe(201);
    let current = await created.json();
    const slug = `http-${randomUUID().slice(0, 8)}`;
    const draft = { title: "HTTP 写作闭环", slug, markdown: "真实存储的第一版正文。\n\n```ts\nconst value = 42;\n```\n\n$ x^2 $", categoryId: null, tagIds: [], pinned: false, publishedAt: null };
    const saved = await request.put(`/api/admin/posts/${current.id}/draft`, { headers: { Origin: origin }, data: { expectedVersion: current.version, draft } });
    expect(saved.status()).toBe(200); current = await saved.json();
    expect((await anonymous.get(`/api/posts/${slug}`)).status()).toBe(404);
    const preview = await request.post("/api/admin/preview", { headers: { Origin: origin }, data: { markdown: draft.markdown } });
    expect(preview.status()).toBe(200); expect(preview.headers()["cache-control"]).toContain("no-store");
    expect((await preview.json()).html).toContain("shiki");
    const publicId = current.draft.id;
    const published = await request.post(`/api/admin/posts/${current.id}/publish`, { headers: { Origin: origin }, data: { expectedVersion: current.version, revisionId: publicId } });
    expect(published.status()).toBe(200); current = await published.json();
    const publicCopy = await anonymous.get(`/api/posts/${slug}`);
    expect(publicCopy.status()).toBe(200); expect((await publicCopy.json()).html).toContain("第一版正文");
    const staleVersion = current.version;
    const modified = await request.put(`/api/admin/posts/${current.id}/draft`, { headers: { Origin: origin }, data: { expectedVersion: staleVersion, draft: { ...draft, markdown: "仅草稿可见的机密短词" } } });
    expect(modified.status()).toBe(200); current = await modified.json();
    const stale = await request.put(`/api/admin/posts/${current.id}/draft`, { headers: { Origin: origin }, data: { expectedVersion: staleVersion, draft: { ...draft, markdown: "过期请求不能覆盖" } } });
    expect(stale.status()).toBe(409);
    expect((await anonymous.get(`/api/posts?q=${encodeURIComponent("机密短词")}`)).status()).toBe(200);
    expect((await (await anonymous.get(`/api/posts?q=${encodeURIComponent("机密短词")}`)).json()).matched).toBe(0);
    expect((await (await anonymous.get(`/api/posts/${slug}`)).json()).html).not.toContain("机密短词");
    const restored = await request.post(`/api/admin/posts/${current.id}/restore`, { headers: { Origin: origin }, data: { expectedVersion: current.version, revisionId: publicId } });
    expect(restored.status()).toBe(200); current = await restored.json();
    expect(current.draft.id).not.toBe(publicId); expect(current.draft.markdown).toContain("第一版正文");
    const withdrawn = await request.post(`/api/admin/posts/${current.id}/unpublish`, { headers: { Origin: origin }, data: { expectedVersion: current.version } });
    expect(withdrawn.status()).toBe(200);
    expect((await anonymous.get(`/posts/${slug}`)).status()).toBe(404);
    expect((await anonymous.get(`/api/posts/${slug}`)).status()).toBe(404);
    expect((await request.get(`/api/admin/posts/${current.id}/revisions`)).status()).toBe(200);
    // Recycle bin: only unpublished articles, read-only while recycled, fully restored afterwards.
    current = await (await request.get(`/api/admin/posts/${current.id}`)).json();
    expect((await anonymous.post(`/api/admin/posts/${current.id}/recycle`, { headers: { Origin: origin }, data: { expectedVersion: current.version } })).status()).toBe(401);
    const recycled = await request.post(`/api/admin/posts/${current.id}/recycle`, { headers: { Origin: origin }, data: { expectedVersion: current.version } });
    expect(recycled.status()).toBe(200); current = await recycled.json(); expect(current.deletedAt).not.toBeNull();
    expect((await (await request.get("/api/admin/posts")).json()).items.some((item: { id: string }) => item.id === current.id)).toBe(false);
    expect((await (await request.get("/api/admin/posts?status=recycled")).json()).items.some((item: { id: string }) => item.id === current.id)).toBe(true);
    expect((await request.put(`/api/admin/posts/${current.id}/draft`, { headers: { Origin: origin }, data: { expectedVersion: current.version, draft } })).status()).toBe(409);
    const back = await request.post(`/api/admin/posts/${current.id}/recycle/restore`, { headers: { Origin: origin }, data: { expectedVersion: current.version } });
    expect(back.status()).toBe(200); expect((await back.json()).deletedAt).toBeNull();
  } finally { await anonymous.dispose(); }
});
