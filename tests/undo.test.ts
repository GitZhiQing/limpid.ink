/// <reference types="vitest/globals" />
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { openDatabase, applyMigrations, type DatabaseContext } from "../src/server/db";
import { initializeAdmin } from "../src/server/admin-account";
import { articleService } from "../src/server/articles";
import { undoService, UNDO_WINDOW_MS } from "../src/server/undo";
import { draftValues, type ArticleData } from "../src/lib/content";
import { parseArchive } from "../src/lib/archive";
import { articles, auditLog, redirects, undoActions } from "../src/server/db/schema";

let context: DatabaseContext;
let owner: string;
let service: ReturnType<typeof articleService>;
const root = path.resolve(".test-data");
beforeAll(async () => {
  if (!existsSync(root)) mkdirSync(root);
  context = openDatabase(path.join(mkdtempSync(path.join(root, "undo-")), "blog.sqlite")); applyMigrations(context);
  owner = await initializeAdmin(context, { email: `owner-${randomBytes(6).toString("hex")}@example.test`, password: randomBytes(24).toString("base64url") });
  service = articleService(context);
});
afterAll(() => context.sqlite.close());

const all = () => parseArchive(new URLSearchParams());
function written(title: string, slug: string, markdown = "正文") {
  const created = service.createArticle(owner);
  return service.saveDraft(created.id, { ...draftValues(created.draft), title, slug, markdown }, created.version, owner);
}
function publish(article: ArticleData) {
  const result = service.publish(article.id, article.draft.id, article.version, owner);
  expect(result.undo).toBeDefined();
  return result;
}
const row = (id: string) => context.db.select().from(articles).where(eq(articles.id, id)).get()!;

describe("撤销发布", () => {
  it("撤销首次发布：回到从未发布的草稿，公开页面和计数都消失", () => {
    const before = written("撤销首次发布", `first-${randomUUID().slice(0, 8)}`);
    const total = service.listPublicPosts(all()).total;
    const published = publish(before);
    expect(service.getPublicPost(published.slug).post?.title).toBe("撤销首次发布");
    const result = undoService(context).apply(published.undo!.id, owner);
    expect(result.paths).toEqual(expect.arrayContaining(["/", "/archive", `/posts/${published.slug}`]));
    const after = service.getAdminArticle(before.id);
    expect(after.status).toBe("draft");
    expect(after.firstPublishedAt).toBeNull(); expect(after.publicUpdatedAt).toBeNull(); expect(after.publishedRevisionId).toBeNull();
    expect(after.version).toBe(published.version + 1);
    expect(() => service.getPublicPost(published.slug)).toThrow();
    expect(service.listPublicPosts(all()).total).toBe(total);
    expect(context.db.select().from(auditLog).where(eq(auditLog.action, "article.publish-undo")).all().some(item => item.resourceId === before.id)).toBe(true);
    // The draft can be published again as usual.
    expect(service.publish(after.id, after.draft.id, after.version, owner).status).toBe("published");
  });

  it("撤销更新公开版：公开内容、更新时间、网址和跳转都回到上一版", () => {
    const slug = `update-${randomUUID().slice(0, 8)}`;
    let current = publish(written("第一版", slug, "第一版正文"));
    const firstPublic = { revision: current.publishedRevisionId, updatedAt: current.publicUpdatedAt, firstPublishedAt: current.firstPublishedAt };
    const renamed = `${slug}-new`;
    current = service.saveDraft(current.id, { ...draftValues(current.draft), title: "第二版", slug: renamed, markdown: "第二版正文" }, current.version, owner);
    current = publish(current);
    expect(service.getPublicPost(renamed).post?.title).toBe("第二版");
    expect(service.getPublicPost(slug).redirect).toBe(renamed);
    undoService(context).apply(current.undo!.id, owner);
    const after = service.getAdminArticle(current.id);
    expect(after.slug).toBe(slug);
    expect(after.publishedRevisionId).toBe(firstPublic.revision);
    expect(after.publicUpdatedAt).toBe(firstPublic.updatedAt);
    expect(after.firstPublishedAt).toBe(firstPublic.firstPublishedAt);
    expect(after.status).toBe("changed"); // the second version is still the draft
    expect(service.getPublicPost(slug).post?.title).toBe("第一版");
    expect(context.db.select().from(redirects).where(eq(redirects.fromSlug, slug)).get()).toBeUndefined();
    expect(() => service.getPublicPost(renamed)).toThrow();
  });

  it("发布时收回的旧地址，撤销后重新指向这篇文章", () => {
    const slug = `reclaim-${randomUUID().slice(0, 8)}`;
    let current = publish(written("来回改名", slug));
    current = publish(service.saveDraft(current.id, { ...draftValues(current.draft), slug: `${slug}-b` }, current.version, owner));
    expect(service.getPublicPost(slug).redirect).toBe(`${slug}-b`);
    // Moving back to the first address takes it out of the redirects.
    current = publish(service.saveDraft(current.id, { ...draftValues(current.draft), slug }, current.version, owner));
    expect(service.getPublicPost(`${slug}-b`).redirect).toBe(slug);
    undoService(context).apply(current.undo!.id, owner);
    expect(service.getPublicPost(`${slug}-b`).post?.title).toBe("来回改名");
    expect(service.getPublicPost(slug).redirect).toBe(`${slug}-b`);
  });
});

describe("撤销撤回与移到回收站", () => {
  it("撤销撤回：同一个公开版本重新公开", () => {
    const published = publish(written("撤销撤回", `withdraw-${randomUUID().slice(0, 8)}`));
    const withdrawn = service.unpublish(published.id, published.version, owner);
    expect(withdrawn.undo).toBeDefined();
    expect(() => service.getPublicPost(published.slug)).toThrow();
    const result = undoService(context).apply(withdrawn.undo!.id, owner);
    expect(result.paths).toContain(`/posts/${published.slug}`);
    expect(service.getPublicPost(published.slug).post?.title).toBe("撤销撤回");
    expect(service.getAdminArticle(published.id).publishedRevisionId).toBe(published.publishedRevisionId);
  });

  it("撤销移到回收站：回到文章列表", () => {
    const draft = written("撤销回收", `recycle-${randomUUID().slice(0, 8)}`);
    const recycled = service.recycle(draft.id, draft.version, owner);
    expect(recycled.deletedAt).not.toBeNull(); expect(recycled.undo).toBeDefined();
    undoService(context).apply(recycled.undo!.id, owner);
    const back = service.getAdminArticle(draft.id);
    expect(back.deletedAt).toBeNull();
    expect(service.listAdminArticles("recycled").some(item => item.id === draft.id)).toBe(false);
  });

  it("重复操作不重复记录撤销", () => {
    const draft = written("重复回收", `again-${randomUUID().slice(0, 8)}`);
    const first = service.recycle(draft.id, draft.version, owner);
    const second = service.recycle(draft.id, first.version, owner);
    expect(second.undo).toBeUndefined();
  });
});

describe("撤销的边界", () => {
  it("同一个撤销请求重复发送，结果相同，不再改动", () => {
    const published = publish(written("重复撤销", `twice-${randomUUID().slice(0, 8)}`));
    const undo = undoService(context);
    undo.apply(published.undo!.id, owner);
    const version = row(published.id).version;
    expect(undo.apply(published.undo!.id, owner).resourceId).toBe(published.id);
    expect(row(published.id).version).toBe(version);
  });

  it("用过以后又重新发布，旧的撤销不能再用", () => {
    const published = publish(written("用过的撤销", `used-${randomUUID().slice(0, 8)}`));
    const undo = undoService(context);
    undo.apply(published.undo!.id, owner);
    const draft = service.getAdminArticle(published.id);
    service.publish(draft.id, draft.draft.id, draft.version, owner);
    expect(() => undo.apply(published.undo!.id, owner)).toThrow(expect.objectContaining({ status: 409, details: { code: "UNDO_USED" } }));
  });

  it("过期后拒绝", () => {
    const published = publish(written("过期", `expired-${randomUUID().slice(0, 8)}`));
    const later = undoService(context, () => new Date(Date.now() + UNDO_WINDOW_MS + 1000));
    expect(() => later.apply(published.undo!.id, owner)).toThrow(expect.objectContaining({ status: 409, details: { code: "UNDO_EXPIRED" } }));
    expect(service.getAdminArticle(published.id).status).toBe("published");
  });

  it("之后公开内容又变了，拒绝撤销，不覆盖", () => {
    const published = publish(written("之后又改了", `stale-${randomUUID().slice(0, 8)}`));
    const withdrawn = service.unpublish(published.id, published.version, owner);
    expect(withdrawn.undo).toBeDefined();
    expect(() => undoService(context).apply(published.undo!.id, owner)).toThrow(expect.objectContaining({ status: 409, details: { code: "UNDO_STALE" } }));
    expect(service.getAdminArticle(published.id).status).toBe("withdrawn");
  });

  it("只改了草稿时仍可撤销发布：自动保存不会挡住撤销", () => {
    const published = publish(written("自动保存", `autosave-${randomUUID().slice(0, 8)}`));
    const saved = service.saveDraft(published.id, { ...draftValues(published.draft), markdown: "撤销期间又写了一句" }, published.version, owner);
    expect(saved.version).toBe(published.version + 1);
    undoService(context).apply(published.undo!.id, owner);
    const after = service.getAdminArticle(published.id);
    expect(after.status).toBe("draft"); expect(after.draft.markdown).toBe("撤销期间又写了一句");
  });

  it("不存在、格式错误或不是博主时拒绝", async () => {
    const published = publish(written("权限", `owner-${randomUUID().slice(0, 8)}`));
    const undo = undoService(context);
    expect(() => undo.apply(randomUUID(), owner)).toThrow(expect.objectContaining({ status: 404 }));
    expect(() => undo.apply("not-a-uuid", owner)).toThrow();
    expect(() => undo.apply(published.undo!.id, "someone-else")).toThrow(expect.objectContaining({ status: 403 }));
    expect(service.getAdminArticle(published.id).status).toBe("published");
  });

  it("新的撤销记录写入时清理过期记录", () => {
    const stale = new Date(Date.now() - UNDO_WINDOW_MS - 1000);
    context.db.insert(undoActions).values({ id: randomUUID(), actorId: owner, kind: "article.recycle", resourceId: randomUUID(), before: "{}", after: "{}", createdAt: stale, expiresAt: stale }).run();
    publish(written("清理", `cleanup-${randomUUID().slice(0, 8)}`));
    expect(context.db.select().from(undoActions).all().every(item => item.expiresAt.getTime() >= Date.now() - 1000)).toBe(true);
  });
});
