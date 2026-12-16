/// <reference types="vitest/globals" />
import { randomBytes, randomUUID } from "node:crypto";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { scratch } from "./support/scratch";
import { openDatabase, applyMigrations, type DatabaseContext } from "../src/server/db";
import { initializeAdmin } from "../src/server/admin-account";
import { momentService } from "../src/server/moments";
import { readSettings, saveSettings, readAbout, saveAboutDraft, publishAbout } from "../src/server/settings";
import { createTaxonomy, taxonomyOverview, taxonomyService, taxonomyUsage } from "../src/server/taxonomy";
import { articleService } from "../src/server/articles";
import { draftValues } from "../src/lib/content";
import { parseArchive, archiveHref } from "../src/lib/archive";

let context: DatabaseContext;
let actor: string;
let filename: string;
beforeAll(async () => {
  filename = path.join(scratch("management"), "blog.sqlite");
  context = openDatabase(filename); applyMigrations(context);
  actor = await initializeAdmin(context, { email: `owner-${randomUUID()}@example.test`, password: randomBytes(24).toString("base64url") });
});
afterAll(() => context.sqlite.close());

describe("站点设置与分类标签", () => {
  it("默认设置仅已知品牌，保存有乐观锁，不写示例文章", () => {
    const before = readSettings(context);
    expect(before.version).toBe(0); expect(before.values.title).toBe("Limpid.Ink");
    expect(articleService(context).listPublicPosts(parseArchive(new URLSearchParams())).total).toBe(0);
    const result = saveSettings({ ...before.values, title: "真实站点", aboutMarkdown: "关于内容来自持久化", homeRecentCount: 6 }, 0, actor, context);
    expect(result.version).toBe(1);
    expect(readSettings(context).values.aboutMarkdown).toBe("关于内容来自持久化");
    expect(() => saveSettings(before.values, 0, actor, context)).toThrow("另一个窗口更新");
    expect(readSettings(context).values.title).toBe("真实站点");
    expect(() => saveSettings({ ...before.values, homeRecentCount: 999 }, result.version, actor, context)).toThrow();
    // The pinned count and the subtitle are no longer settings: a save naming them is refused, and
    // settings stored with them still load.
    expect(() => saveSettings({ ...result.values, homePinnedCount: 2 }, result.version, actor, context)).toThrow();
    expect(() => saveSettings({ ...result.values, subtitle: "旧副标题" }, result.version, actor, context)).toThrow();
    const stored = context.sqlite.prepare("SELECT value FROM site_settings WHERE singleton = 1").get() as { value: string };
    // Settings from before the home orders existed: the count is ignored, the orders take their defaults.
    const { homeOrder: _order, homePinnedOrder: _pinnedOrder, homePinnedIds: _ids, lineBreaks: _breaks, pageViews: _pageViews, commentsEnabled: _commentsEnabled, ...older } = JSON.parse(stored.value);
    context.sqlite.prepare("UPDATE site_settings SET value = ? WHERE singleton = 1").run(JSON.stringify({ ...older, homePinnedCount: 1, subtitle: "旧副标题" }));
    expect(readSettings(context).values).toEqual({ ...result.values, homeOrder: "updated", homePinnedOrder: "updated", homePinnedIds: [] });
    expect(() => saveSettings({ ...result.values, homePinnedOrder: "random" }, result.version, actor, context)).toThrow();
    expect(() => saveSettings({ ...result.values, homePinnedIds: ["not-an-id"] }, result.version, actor, context)).toThrow();
    expect(before.values.lineBreaks).toBe("preserve");
    expect(readSettings(context).values.lineBreaks).toBe("preserve");
    expect(() => saveSettings({ ...result.values, lineBreaks: "unknown" }, result.version, actor, context)).toThrow();
    const changed = saveSettings({ ...result.values, lineBreaks: "strict" }, result.version, actor, context);
    expect(readSettings(context).values.lineBreaks).toBe("strict");
    expect(changed.version).toBe(result.version + 1);
    saveSettings(result.values, changed.version, actor, context);
  });
  it("关于页沿用原正文，自动保存不发布，站点设置与草稿互不覆盖", () => {
    const before = readSettings(context);
    const page = readAbout(context);
    expect(page).toMatchObject({ markdown: before.values.aboutMarkdown, changed: false });
    expect(() => saveAboutDraft("未授权", page.version, randomUUID(), context)).toThrow();
    expect(() => saveAboutDraft("a".repeat(65537), page.version, actor, context)).toThrow();
    const draft = saveAboutDraft("仅关于页可见的草稿", page.version, actor, context);
    expect(draft.changed).toBe(true);
    expect(readSettings(context)).toEqual(before);
    expect(saveAboutDraft(draft.markdown, draft.version, actor, context)).toEqual(draft);
    expect(() => saveAboutDraft("另一个窗口", page.version, actor, context)).toThrow("另一个窗口");
    expect(() => publishAbout(page.version, actor, context)).toThrow("另一个窗口");
    expect(() => saveSettings({ ...before.values, aboutMarkdown: "旧客户端" }, before.version, actor, context)).toThrow("未发布");
    const changed = saveSettings({ ...before.values, description: "新的站点描述" }, before.version, actor, context);
    expect(readAbout(context)).toEqual(draft);
    expect(() => publishAbout(draft.version, randomUUID(), context)).toThrow();
    const published = publishAbout(draft.version, actor, context);
    expect(published.changed).toBe(false);
    expect(readSettings(context).values).toEqual({ ...changed.values, aboutMarkdown: draft.markdown });
    expect(() => saveSettings(before.values, changed.version, actor, context)).toThrow("另一个窗口");
    expect(articleService(context).listAdminArticles()).toHaveLength(0);
    const empty = saveAboutDraft("", published.version, actor, context);
    expect(readAbout(context).markdown).toBe("");
    expect(saveAboutDraft(published.markdown, empty.version, actor, context).changed).toBe(false);
    saveSettings(before.values, readSettings(context).version, actor, context);
  });
  it("分类标签名称可更新而slug稳定，历史引用阻止删除", () => {
    const category = createTaxonomy({ kind: "category", name: "旧分类", slug: "stable-category" }, context);
    const tag = createTaxonomy({ kind: "tag", name: "旧标签", slug: "stable-tag" }, context);
    let post = articleService(context).createArticle(actor);
    post = articleService(context).saveDraft(post.id, { ...draftValues(post.draft), title: "引用测试", markdown: "分类标签引用内容", categoryId: category.id, tagIds: [tag.id] }, post.version, actor);
    post = articleService(context).publish(post.id, post.draft.id, post.version, actor);
    taxonomyService(context).change(category.id, { kind: "category", name: "新分类", expectedVersion: category.version }, actor);
    const renamed = taxonomyOverview(context).categories.find(item => item.id === category.id)!;
    expect(renamed.slug).toBe("stable-category"); expect(renamed.version).toBe(2); expect(renamed.publicCount).toBe(1);
    expect(articleService(context).getPublicPost(post.slug).post?.category?.name).toBe("新分类");
    expect(() => taxonomyService(context).change(category.id, { kind: "category", name: "过期改名", expectedVersion: 1 }, actor)).toThrow("已被修改");
    // The detail pane lists the articles that use it and where: the public version first.
    expect(taxonomyUsage("category", category.id, context)).toEqual([expect.objectContaining({ id: post.id, title: "引用测试", scope: "公开版" })]);
    post = articleService(context).saveDraft(post.id, { ...draftValues(post.draft), tagIds: [] }, post.version, actor);
    expect(taxonomyUsage("tag", tag.id, context)[0]).toMatchObject({ id: post.id, scope: "公开版" });
    post = articleService(context).unpublish(post.id, post.version, actor);
    expect(taxonomyUsage("tag", tag.id, context)[0]).toMatchObject({ id: post.id, scope: "仅历史版本" });
    expect(taxonomyUsage("category", category.id, context)[0]).toMatchObject({ scope: "草稿" });
    expect(() => taxonomyService(context).remove({ kind: "category", ids: [category.id] }, actor)).toThrow("历史版本");
    expect(() => taxonomyService(context).remove({ kind: "tag", ids: [tag.id] }, actor)).toThrow("历史版本");
    const unused = createTaxonomy({ kind: "tag", name: "未使用", slug: "unused" }, context);
    taxonomyService(context).remove({ kind: "tag", ids: [unused.id] }, actor);
    expect(taxonomyOverview(context).tags.some(item => item.id === unused.id)).toBe(false);
    expect(taxonomyOverview(context).tags.find(item => item.id === tag.id)?.references).toBeGreaterThan(0);
  });
  it("归档分页可访问全部匹配文章且总数准确", () => {
    const service = articleService(context);
    for (let index = 0; index < 7; index++) {
      let post = service.createArticle(actor);
      post = service.saveDraft(post.id, { ...draftValues(post.draft), title: `分页专用文字 ${index}`, markdown: "可访问的全部真实结果" }, post.version, actor);
      service.publish(post.id, post.draft.id, post.version, actor);
    }
    const filters = parseArchive(new URLSearchParams("q=分页专用文字"));
    const first = service.listPublicPosts(filters, 3), second = service.listPublicPosts({ ...filters, page: 2 }, 3), third = service.listPublicPosts({ ...filters, page: 3 }, 3);
    expect(first.matched).toBe(7); expect(second.matched).toBe(7); expect(third.pages).toBe(3);
    expect(new Set([...first.items, ...second.items, ...third.items].map(item => item.slug)).size).toBe(7);
    expect(service.listPublicPosts({ ...filters, page: 999 }, 3).page).toBe(3);
  });
  it("归档规范化、中文参数和重复标签使用稳定URL", () => {
    const value = parseArchive(new URLSearchParams("tag=b&tag=a&tag=a&month=2026-99&order=invalid&q=+中文+"));
    expect(value.tags).toEqual(["a", "b"]); expect(value.month).toBe(""); expect(value.order).toBe("desc");
    expect(archiveHref(value)).toBe("/archive?tag=a&tag=b&q=%E4%B8%AD%E6%96%87");
  });
  it("关闭数据库后另一进程仍可读设置、小记和稳定分类", () => {
    momentService(context).create({ id: randomUUID(), text: "另一进程能读到的小记" }, actor);
    context.sqlite.close(); context = openDatabase(filename);
    expect(readSettings(context).values.title).toBe("真实站点");
    expect(momentService(context).listPublic().items.length).toBeGreaterThan(0);
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", "import Database from 'better-sqlite3'; const db=new Database(process.argv[1],{readonly:true}); console.log(JSON.stringify({settings:db.prepare('SELECT COUNT(*) AS n FROM site_settings').get().n,moments:db.prepare(\"SELECT COUNT(*) AS n FROM moments WHERE visibility = 'public'\").get().n})); db.close();", filename], { cwd: process.cwd(), encoding: "utf8" });
    expect(child.status).toBe(0); expect(JSON.parse(child.stdout).settings).toBe(1); expect(JSON.parse(child.stdout).moments).toBeGreaterThan(0);
  });
});
