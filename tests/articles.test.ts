/// <reference types="vitest/globals" />
import { randomBytes } from "node:crypto";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { scratch } from "./support/scratch";
import { openDatabase, applyMigrations, type DatabaseContext } from "../src/server/db";
import { initializeAdmin } from "../src/server/admin-account";
import { articleService } from "../src/server/articles";
import { createTaxonomy } from "../src/server/taxonomy";
import { parseArchive } from "../src/lib/archive";
import { draftValues } from "../src/lib/content";

let context: DatabaseContext;
let owner: string;
let service: ReturnType<typeof articleService>;
let filename: string;
beforeAll(async () => {
  filename = path.join(scratch("articles"), "blog.sqlite");
  context = openDatabase(filename); applyMigrations(context);
  owner = await initializeAdmin(context, { email: `owner-${randomBytes(6).toString("hex")}@example.test`, password: randomBytes(24).toString("base64url") });
  service = articleService(context);
});
afterAll(() => context.sqlite.close());

const all = () => parseArchive(new URLSearchParams());

describe("真实 SQLite 文章版本与发布", () => {
  it("空库不注入示例；未发布内容不出现在公开查询", () => {
    expect(service.listPublicPosts(all()).total).toBe(0);
    const article = service.createArticle(owner);
    expect(article.draft.markdown).toBe(""); expect(article.status).toBe("draft");
    expect(service.listPublicPosts(all()).total).toBe(0);
    expect(() => service.getPublicPost(article.slug)).toThrow();
  });
  it("保存、公开快照隔离、撤回和恢复形成闭环", () => {
    let current = service.createArticle(owner);
    current = service.saveDraft(current.id, { ...draftValues(current.draft), title: "中文文章", slug: "real-persistence", markdown: "第一版正文，含有 100% 和 a_b。" }, current.version, owner);
    const publicId = current.draft.id;
    current = service.publish(current.id, publicId, current.version, owner);
    const initialTime = current.publicUpdatedAt;
    expect(service.getPublicPost("real-persistence").post?.markdown).toContain("第一版正文");
    current = service.saveDraft(current.id, { ...draftValues(current.draft), title: "未发布的改名", markdown: "第二版私人草稿" }, current.version, owner);
    expect(current.status).toBe("changed");
    expect(service.getPublicPost("real-persistence").post?.title).toBe("中文文章");
    expect(service.listPublicPosts(parseArchive(new URLSearchParams("q=私人草稿"))).matched).toBe(0);
    expect(current.publicUpdatedAt).toBe(initialTime);
    const restored = service.restore(current.id, publicId, current.version, owner);
    expect(restored.draft.id).not.toBe(publicId); expect(restored.draft.markdown).toContain("第一版正文");
    expect(service.listRevisions(current.id).items.some(item => item.id === publicId)).toBe(true);
    current = service.publish(current.id, restored.draft.id, restored.version, owner);
    expect(current.publicUpdatedAt).toBe(initialTime);
    current = service.unpublish(current.id, current.version, owner);
    expect(current.status).toBe("withdrawn");
    expect(() => service.getPublicPost("real-persistence")).toThrow();
    expect(service.listPublicPosts(all()).total).toBe(0);
    expect(service.listRevisions(current.id).items.length).toBeGreaterThan(2);
  });
  it("乐观锁 409 不覆盖内容；无实质改变不创建新版本", () => {
    let current = service.createArticle(owner);
    const stale = current.version;
    const first = { ...draftValues(current.draft), title: "并发文章", markdown: "窗口 A 已保存" };
    current = service.saveDraft(current.id, first, stale, owner);
    expect(() => service.saveDraft(current.id, { ...first, markdown: "窗口 B 过期保存" }, stale, owner)).toThrowError("内容已在另一个窗口更新");
    expect(service.getAdminArticle(current.id).draft.markdown).toBe("窗口 A 已保存");
    const noOp = service.saveDraft(current.id, draftValues(current.draft), current.version, owner);
    expect(noOp.version).toBe(current.version); expect(noOp.draft.id).toBe(current.draft.id);
  });
  it("分类与多个标签按发布版关系 AND 查询，特殊 LIKE 字符被转义", () => {
    const category = createTaxonomy({ kind: "category", name: "设计", slug: "design" }, context);
    const a = createTaxonomy({ kind: "tag", name: "排版", slug: "typography" }, context);
    const b = createTaxonomy({ kind: "tag", name: "Markdown", slug: "markdown" }, context);
    let current = service.createArticle(owner);
    current = service.saveDraft(current.id, { ...draftValues(current.draft), title: "归档测试", slug: "archive-test", markdown: "正文 100% 与 a_b 中文短词。", categoryId: category.id, tagIds: [a.id, b.id] }, current.version, owner);
    current = service.publish(current.id, current.draft.id, current.version, owner);
    expect(service.listPublicPosts(parseArchive(new URLSearchParams("category=design&tag=markdown&tag=typography"))).matched).toBe(1);
    expect(service.listPublicPosts(parseArchive(new URLSearchParams("tag=unknown"))).matched).toBe(0);
    expect(service.listPublicPosts(parseArchive(new URLSearchParams("q=%25"))).matched).toBe(1);
    expect(service.listPublicPosts(parseArchive(new URLSearchParams("q=a_b"))).matched).toBe(1);
    expect(service.listPublicPosts(parseArchive(new URLSearchParams("q=中文短词"))).matched).toBe(1);
    // The admin list describes the current draft: its category, tags in slug order, and plain-text length.
    let row = service.listAdminArticles("归档测试").find(item => item.id === current.id)!;
    expect(row.category?.slug).toBe("design");
    expect(row.tags.map(tag => tag.slug)).toEqual(["markdown", "typography"]);
    expect(row.draftNumber).toBe(current.draft.number);
    expect(row.characters).toBe("正文100%与a_b中文短词。".length);
    current = service.saveDraft(current.id, { ...draftValues(current.draft), tagIds: [], pinned: true }, current.version, owner);
    row = service.listAdminArticles("归档测试").find(item => item.id === current.id)!;
    expect(row.tags).toEqual([]); expect(row.pinned).toBe(true); expect(row.status).toBe("changed");
    expect(service.listPublicPosts(parseArchive(new URLSearchParams("tag=markdown&tag=typography"))).matched).toBe(1);
    expect(service.publicTaxonomy().tags.some(tag => tag.slug === "markdown")).toBe(true);
  });
  it("首页列出全部置顶文章，再列最近更新的其余文章", () => {
    const publishOne = (title: string, pinned: boolean) => {
      let post = service.createArticle(owner);
      post = service.saveDraft(post.id, { ...draftValues(post.draft), title, markdown: "正文", pinned }, post.version, owner);
      return service.publish(post.id, post.draft.id, post.version, owner);
    };
    const pinnedTitles = ["置顶甲", "置顶乙", "置顶丙"];
    for (const title of pinnedTitles) publishOne(title, true);
    for (const title of ["普通甲", "普通乙"]) publishOne(title, false);
    // Pinned only in an unpublished draft: not pinned on the home page yet.
    let draftPinned = publishOne("草稿里才置顶", false);
    draftPinned = service.saveDraft(draftPinned.id, { ...draftValues(draftPinned.draft), pinned: true }, draftPinned.version, owner);
    const { pinned, recent } = service.homePosts({ recentLimit: 2 });
    expect(pinned.map(post => post.title)).toEqual(expect.arrayContaining(pinnedTitles));
    expect(pinned.every(post => post.pinned)).toBe(true);
    expect(pinned.map(post => post.title)).not.toContain("草稿里才置顶");
    expect(recent).toHaveLength(2);
    expect(recent.some(post => post.pinned)).toBe(false);
    expect(recent.map(post => post.title)).toContain("草稿里才置顶");
    // The settings list the same pinned articles; a hand-made order is what the home page shows.
    const listed = service.homePinned();
    expect(listed.map(item => item.title).sort()).toEqual(pinned.map(post => post.title).sort());
    const reversed = [...listed].reverse().map(item => item.id);
    expect(service.homePosts({ pinnedOrder: "custom", pinnedIds: reversed }).pinned.map(post => post.title)).toEqual([...listed].reverse().map(item => item.title));
    // By first publication, the rest come newest published first.
    const byPublished = service.homePosts({ recentLimit: 50, order: "published" }).recent;
    expect(byPublished.map(post => post.publishedAt)).toEqual([...byPublished.map(post => post.publishedAt)].sort().reverse());
  });
  it("标题改名保持地址；显式改 slug 在发布时登记安全重定向", () => {
    let current = service.createArticle(owner);
    current = service.saveDraft(current.id, { ...draftValues(current.draft), title: "旧标题", slug: "old-address", markdown: "有内容" }, current.version, owner);
    current = service.publish(current.id, current.draft.id, current.version, owner);
    current = service.saveDraft(current.id, { ...draftValues(current.draft), title: "新标题" }, current.version, owner);
    expect(current.draft.slug).toBe("old-address");
    current = service.saveDraft(current.id, { ...draftValues(current.draft), slug: "new-address" }, current.version, owner);
    expect(service.getPublicPost("old-address").post?.title).toBe("旧标题");
    expect(() => service.getPublicPost("new-address")).toThrow();
    current = service.publish(current.id, current.draft.id, current.version, owner);
    expect(service.getPublicPost("old-address").redirect).toBe("new-address");
    // "编辑本文" on the public page finds the article by either address.
    expect(service.articleIdForSlug("new-address")).toBe(current.id);
    expect(service.articleIdForSlug("old-address")).toBe(current.id);
    expect(service.articleIdForSlug("no-such-address")).toBe(null);
    current = service.unpublish(current.id, current.version, owner);
    expect(() => service.getPublicPost("old-address")).toThrow();
    expect(service.articleIdForSlug("new-address")).toBe(current.id);
  });
  it("重复发布幂等；不接受过期确认对象、未完成媒体或未来定时发布", () => {
    let current = service.createArticle(owner);
    current = service.saveDraft(current.id, { ...draftValues(current.draft), title: "发布校验", markdown: "正文" }, current.version, owner);
    const expected = current.version, id = current.draft.id;
    current = service.publish(current.id, id, expected, owner);
    expect(service.publish(current.id, id, expected, owner).version).toBe(current.version);
    expect(() => service.saveDraft(current.id, { ...draftValues(current.draft), markdown: "![未上传](/media/not-ready)" }, current.version, owner)).toThrowError("本机图片地址须为");
    expect(service.getAdminArticle(current.id).version).toBe(current.version);
    current = service.saveDraft(current.id, { ...draftValues(current.draft), markdown: "新正文" }, current.version, owner);
    expect(() => service.publish(current.id, id, current.version, owner)).toThrowError("待发布版本不是当前草稿");
    current = service.saveDraft(current.id, { ...draftValues(current.draft), markdown: "正文", publishedAt: "2099-01-01T00:00:00Z" }, current.version, owner);
    // An already-published article's first publication date is immutable; test a new one for scheduling.
    let future = service.createArticle(owner);
    future = service.saveDraft(future.id, { ...draftValues(future.draft), title: "未来", markdown: "正文", publishedAt: "2099-01-01T00:00:00Z" }, future.version, owner);
    expect(() => service.publish(future.id, future.draft.id, future.version, owner)).toThrowError("第一版不支持定时发布");
  });
  it("回收站只接收未发布文章，保留全部版本，恢复后原样回到列表", () => {
    let draft = service.createArticle(owner);
    draft = service.saveDraft(draft.id, { ...draftValues(draft.draft), title: "可回收草稿", slug: "recyclable-draft", markdown: "第一版" }, draft.version, owner);
    draft = service.saveDraft(draft.id, { ...draftValues(draft.draft), markdown: "第二版" }, draft.version, owner);
    const revisions = service.listRevisions(draft.id).items.length;
    const recycled = service.recycle(draft.id, draft.version, owner);
    expect(recycled.deletedAt).not.toBeNull();
    expect(service.listAdminArticles().some(item => item.id === draft.id)).toBe(false);
    expect(service.listAdminArticles("", "recycled").map(item => item.id)).toContain(draft.id);
    // Recycled articles are read-only, and their slug stays reserved so restoring never collides.
    expect(() => service.saveDraft(draft.id, { ...draftValues(recycled.draft), markdown: "回收后改写" }, recycled.version, owner)).toThrowError("回收站");
    let other = service.createArticle(owner);
    expect(() => service.saveDraft(other.id, { ...draftValues(other.draft), slug: "recyclable-draft" }, other.version, owner)).toThrow();
    // Repeating the request is harmless; a stale version is rejected.
    expect(service.recycle(draft.id, draft.version, owner).version).toBe(recycled.version);
    expect(() => service.restoreFromRecycle(draft.id, draft.version, owner)).toThrow();
    const restored = service.restoreFromRecycle(draft.id, recycled.version, owner);
    expect(restored.deletedAt).toBeNull(); expect(restored.draft.markdown).toBe("第二版");
    expect(service.listRevisions(draft.id).items.length).toBe(revisions);
    expect(service.listAdminArticles().some(item => item.id === draft.id)).toBe(true);
    // A published article must be withdrawn first.
    other = service.saveDraft(other.id, { ...draftValues(other.draft), title: "已发布不能回收", markdown: "正文" }, other.version, owner);
    other = service.publish(other.id, other.draft.id, other.version, owner);
    expect(() => service.recycle(other.id, other.version, owner)).toThrowError("先撤回");
    other = service.unpublish(other.id, other.version, owner);
    expect(service.recycle(other.id, other.version, owner).deletedAt).not.toBeNull();
    expect(() => service.getPublicPost(other.slug)).toThrow();
  });
  it("重开连接与另一 Node 进程都能读取已提交内容", () => {
    const total = service.listPublicPosts(all()).total;
    context.sqlite.close(); context = openDatabase(filename); service = articleService(context);
    expect(service.listPublicPosts(all()).total).toBe(total);
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", "import Database from 'better-sqlite3'; const db = new Database(process.argv[1], {readonly:true}); console.log(JSON.stringify({published: db.prepare('SELECT COUNT(*) AS n FROM articles WHERE published_revision_id IS NOT NULL').get().n, revisions: db.prepare('SELECT COUNT(*) AS n FROM article_revisions').get().n})); db.close();", filename], { encoding: "utf8", cwd: process.cwd() });
    expect(child.status).toBe(0); expect(JSON.parse(child.stdout).published).toBe(total);
    expect(JSON.parse(child.stdout).revisions).toBeGreaterThan(5);
  });
});
