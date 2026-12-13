import { expect, type APIRequestContext, type BrowserContext } from "@playwright/test";
import { openDatabase } from "../../src/server/db";
import { createAuthentication } from "../../src/server/auth";
import { readConfig } from "../../src/server/config";
import type { DraftInput } from "../../src/lib/content";

/* Shared by the browser tests. The server, its database and the owner account are set up once per run
   by global-setup.ts; these read where they are from the environment it exported. */

const required = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} 未设置：浏览器测试要用 npm run test:e2e 启动。`);
  return value;
};
export const origin = required("E2E_ORIGIN");
export const owner = { email: required("E2E_ADMIN_EMAIL"), password: required("E2E_ADMIN_PASSWORD") };
export const databasePath = required("E2E_DATABASE_PATH");
export const authSecret = required("E2E_AUTH_SECRET");
/** Same-origin header every admin write needs. */
export const sameOrigin = { Origin: origin };

/** Sign `context` in as the owner without the login page. The session is made by the same auth library,
 *  against the test database, through its server API: that skips the per-request sign-in limits, which
 *  the auth tests exercise over HTTP on their own. Each call is a new session (a new device), so a test
 *  can sign one context out without affecting another. */
let auth: ReturnType<typeof createAuthentication> | null = null;
export async function session(context: BrowserContext) {
  auth ??= createAuthentication(openDatabase(databasePath), readConfig({ APP_URL: origin, DATABASE_PATH: databasePath, AUTH_SECRET: authSecret }));
  const response = await auth.api.signInEmail({ body: owner, asResponse: true, headers: new Headers({ origin }) });
  expect(response.status, "测试账号登录").toBe(200);
  for (const cookie of response.headers.getSetCookie()) {
    const first = cookie.split(";")[0], equal = first.indexOf("=");
    await context.addCookies([{ name: first.slice(0, equal), value: first.slice(equal + 1), url: origin, httpOnly: true, sameSite: "Lax" }]);
  }
}

type Draft = Partial<DraftInput> & { title: string; slug: string };
/** A new article with this draft, through the admin API. Returns the article as the API does. */
export async function createArticle(request: APIRequestContext, draft: Draft) {
  const created = await (await request.post("/api/admin/posts", { headers: sameOrigin, data: {} })).json();
  const response = await request.put(`/api/admin/posts/${created.id}/draft`, {
    headers: sameOrigin,
    data: { expectedVersion: created.version, draft: { markdown: "正文", categoryId: null, tagIds: [], pinned: false, publishedAt: null, ...draft } }
  });
  expect(response.status(), `保存草稿《${draft.title}》`).toBe(200);
  return response.json();
}
/** Publish the article's current draft. */
export async function publishArticle(request: APIRequestContext, article: { id: string; version: number; draft: { id: string } }) {
  const response = await request.post(`/api/admin/posts/${article.id}/publish`, { headers: sameOrigin, data: { expectedVersion: article.version, revisionId: article.draft.id } });
  expect(response.status(), "发布文章").toBe(200);
  return response.json();
}
/** Upload an image the way the admin does (one request per file). Returns the media record. */
export async function uploadImage(request: APIRequestContext, name: string, buffer: Buffer, type = "image/png") {
  const response = await request.post("/api/admin/media", { headers: { ...sameOrigin, "content-type": type, "x-upload-id": crypto.randomUUID(), "x-file-name": encodeURIComponent(name) }, data: buffer });
  expect(response.status(), `上传图片 ${name}`).toBe(201);
  return response.json() as Promise<{ id: string; alt: string; width: number; height: number }>;
}
