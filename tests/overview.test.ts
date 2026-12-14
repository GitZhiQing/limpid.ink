/// <reference types="vitest/globals" />
import { randomBytes, randomUUID } from "node:crypto";
import path from "node:path";
import sharp from "sharp";
import { scratch } from "./support/scratch";
import { openDatabase, applyMigrations, type DatabaseContext } from "../src/server/db";
import { initializeAdmin } from "../src/server/admin-account";
import { articleService } from "../src/server/articles";
import { momentService } from "../src/server/moments";
import { createTaxonomy } from "../src/server/taxonomy";
import { mediaService } from "../src/server/media";
import { adminOverview, listTrash } from "../src/server/overview";
import { writingStats } from "../src/server/writing-stats";
import { undoService } from "../src/server/undo";
import { draftValues } from "../src/lib/content";
import { SIDEBAR_TAGS } from "../src/lib/overview";

let context: DatabaseContext;
let owner: string;
beforeAll(async () => {
  context = openDatabase(path.join(scratch("overview"), "blog.sqlite")); applyMigrations(context);
  owner = await initializeAdmin(context, { email: `owner-${randomBytes(6).toString("hex")}@example.test`, password: randomBytes(24).toString("base64url") });
});
afterAll(() => context.sqlite.close());

const png = () => sharp({ create: { width: 40, height: 30, channels: 3, background: { r: 90, g: 90, b: 90 } } }).png().toBuffer();

describe("侧栏计数", () => {
  it("空站点全为零", () => {
    expect(adminOverview(owner, context)).toEqual({ articles: { all: 0, draft: 0, published: 0, changed: 0, withdrawn: 0 }, moments: 0, media: 0, trash: 0, categories: [], tags: [], tagTotal: 0 });
  });

  it("文章各状态、分类在用篇数、最常用的标签都按当前草稿计算，回收站里的不算", async () => {
    const articles = articleService(context);
    const essay = createTaxonomy({ kind: "category", name: "随笔", slug: "essay" }, context, owner);
    const empty = createTaxonomy({ kind: "category", name: "空分类", slug: "empty" }, context, owner);
    const tagIds = Array.from({ length: SIDEBAR_TAGS + 2 }, (_, index) => createTaxonomy({ kind: "tag", name: `标签${index}`, slug: `tag-${index}` }, context, owner).id);
    const write = (title: string, extra: Partial<ReturnType<typeof draftValues>> = {}) => {
      const created = articles.createArticle(owner);
      return articles.saveDraft(created.id, { ...draftValues(created.draft), title, slug: `post-${randomUUID().slice(0, 8)}`, markdown: "正文", ...extra }, created.version, owner);
    };
    // 1 draft, 1 published, 1 changed, 1 withdrawn, 1 recycled.
    const draft = write("草稿", { categoryId: essay.id, tagIds: tagIds.slice(0, 3) });
    const edited = articles.saveDraft(draft.id, { ...draftValues(draft.draft), markdown: "另一段正文" }, draft.version, owner);
    const activity = writingStats(owner, context);
    expect(activity.days).toHaveLength(365);
    expect(activity.days.at(-1)?.posts).toBe(1);
    expect(activity.characters).toBe(5);
    articles.saveDraft(edited.id, { ...draftValues(edited.draft), markdown: "正文" }, edited.version, owner);
    let published = write("已发布", { categoryId: essay.id, tagIds: tagIds.slice(0, 2) });
    published = articles.publish(published.id, published.draft.id, published.version, owner);
    let changed = write("有修改", { tagIds: [tagIds[0]] });
    changed = articles.publish(changed.id, changed.draft.id, changed.version, owner);
    articles.saveDraft(changed.id, { ...draftValues(changed.draft), markdown: "改过的正文" }, changed.version, owner);
    let withdrawn = write("撤回");
    withdrawn = articles.publish(withdrawn.id, withdrawn.draft.id, withdrawn.version, owner);
    articles.unpublish(withdrawn.id, withdrawn.version, owner);
    const binned = write("回收", { categoryId: essay.id, tagIds: tagIds.slice(0, 6) });
    articles.recycle(binned.id, binned.version, owner);
    momentService(context).create({ id: randomUUID(), text: "一条小记" }, owner);

    const overview = adminOverview(owner, context);
    expect(overview.articles).toEqual({ all: 4, draft: 1, published: 1, changed: 1, withdrawn: 1 });
    expect(overview.moments).toBe(1);
    expect(overview.trash).toBe(1);
    // In the owner's order: a new category goes last.
    expect(overview.categories).toEqual([
      { id: essay.id, name: "随笔", slug: "essay", count: 2 },
      { id: empty.id, name: "空分类", slug: "empty", count: 0 }
    ]);
    // Only tags in use, most used first, at most SIDEBAR_TAGS; the total counts every tag.
    expect(overview.tags.map(tag => [tag.name, tag.count])).toEqual([["标签0", 3], ["标签1", 2], ["标签2", 1]]);
    expect(overview.tagTotal).toBe(SIDEBAR_TAGS + 2);
  });

  it("不是博主时拒绝", () => {
    expect(() => adminOverview("someone-else", context)).toThrow(expect.objectContaining({ status: 403 }));
    expect(() => listTrash("someone-else", context)).toThrow(expect.objectContaining({ status: 403 }));
  });
});

describe("统一回收站", () => {
  it("文章和图片在一起，最近移入的在前；未命名草稿用正文开头", async () => {
    const articles = articleService(context);
    const created = articles.createArticle(owner);
    const untitled = articles.saveDraft(created.id, { ...draftValues(created.draft), title: "", slug: `untitled-${randomUUID().slice(0, 8)}`, markdown: "没有标题的\n草稿正文" }, created.version, owner);
    articles.recycle(untitled.id, untitled.version, owner);
    const image = await mediaService(context).upload({ id: randomUUID(), name: "回收的图.png", type: "image/png", bytes: await png() }, owner);
    await new Promise(resolve => setTimeout(resolve, 5));
    mediaService(context).recycle(image.id, image.version, owner);

    const items = listTrash(owner, context);
    expect(items[0]).toMatchObject({ kind: "media", id: image.id, title: "回收的图.png" });
    expect(items[0].detail).toMatch(/^40 × 30 · \d/);
    expect(items[0].deletedAt).not.toBeNull();
    const article = items.find(item => item.id === untitled.id)!;
    expect(article).toMatchObject({ kind: "article", title: "没有标题的 草稿正文", detail: `/posts/${untitled.draft.slug}` });
    expect(items.every((item, index) => index === 0 || (items[index - 1].deletedAt ?? "") >= (item.deletedAt ?? ""))).toBe(true);
    expect(adminOverview(owner, context).trash).toBe(items.length);
  });

  it("回收图片可以撤销；之后又被恢复过就不能再撤销", async () => {
    const service = mediaService(context);
    const image = await service.upload({ id: randomUUID(), name: "撤销回收.png", type: "image/png", bytes: await png() }, owner);
    const result = service.recycle(image.id, image.version, owner);
    expect(result.undo).toBeDefined();
    undoService(context).apply(result.undo!.id, owner);
    const back = service.get(image.id);
    expect(back.item.state).toBe("ready");
    expect(listTrash(owner, context).some(item => item.id === image.id)).toBe(false);

    const again = service.recycle(image.id, back.item.version, owner);
    service.restore(image.id, service.get(image.id).item.version, owner);
    expect(() => undoService(context).apply(again.undo!.id, owner)).toThrow(expect.objectContaining({ status: 409, details: { code: "UNDO_STALE" } }));
  });
});
