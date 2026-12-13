/// <reference types="vitest/globals" />
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { eq } from "drizzle-orm";
import { scratch } from "./support/scratch";
import { openDatabase, applyMigrations, type DatabaseContext } from "../src/server/db";
import { initializeAdmin } from "../src/server/admin-account";
import { momentService, parseMomentCursor } from "../src/server/moments";
import { readSettings, saveSettings } from "../src/server/settings";
import { createTaxonomy, taxonomyOverview, taxonomyService, taxonomyUsage } from "../src/server/taxonomy";
import { articleService } from "../src/server/articles";
import { draftValues } from "../src/lib/content";
import { parseArchive, archiveHref } from "../src/lib/archive";
import { moments } from "../src/server/db/schema";

let context: DatabaseContext;
let actor: string;
let filename: string;
beforeAll(async () => {
  filename = path.join(scratch("management"), "blog.sqlite");
  context = openDatabase(filename); applyMigrations(context);
  actor = await initializeAdmin(context, { email: `owner-${randomUUID()}@example.test`, password: randomBytes(24).toString("base64url") });
});
afterAll(() => context.sqlite.close());

it("旧小记升级完整保留正文、时间、版本并隔离私人文字", () => {
  const old = openDatabase(path.join(scratch("upgrade"), "blog.sqlite"));
  try {
    old.sqlite.exec("CREATE TABLE categories(id TEXT PRIMARY KEY, slug TEXT UNIQUE, name TEXT NOT NULL); CREATE TABLE tags(id TEXT PRIMARY KEY, slug TEXT UNIQUE, name TEXT NOT NULL); CREATE TABLE moments(id TEXT PRIMARY KEY, text TEXT NOT NULL, published_at INTEGER, version INTEGER NOT NULL DEFAULT 1); CREATE INDEX moments_cursor_idx ON moments(published_at,id);");
    const publicId = randomUUID(), privateId = randomUUID(), at = Date.now();
    old.sqlite.prepare("INSERT INTO moments(id,text,published_at,version) VALUES (?,?,?,?)").run(publicId, "已有公开小记", at, 3);
    old.sqlite.prepare("INSERT INTO moments(id,text,published_at,version) VALUES (?,?,?,?)").run(privateId, "已有私人小记", null, 2);
    old.sqlite.exec(readFileSync(path.resolve("drizzle/0003_content-management.sql"), "utf8"));
    old.sqlite.exec(readFileSync(path.resolve("drizzle/0004_media-storage.sql"), "utf8"));
    const live = momentService(old).listPublic();
    expect(live.items).toEqual([{ id: publicId, text: "已有公开小记", publishedAt: new Date(at).toISOString(), images: [] }]);
    expect((old.sqlite.prepare("SELECT text,version FROM moments WHERE id=?").get(privateId) as { text: string; version: number })).toEqual({ text: "已有私人小记", version: 2 });
  } finally { old.sqlite.close(); }
});

describe("小记真实草稿发布闭环", () => {
  it("创建幂等且未公开前不出现在公开API", () => {
    const service = momentService(context), id = randomUUID();
    const before = service.listPublic().items.length;
    const created = service.create(id, "本地的新小记", actor);
    expect(created.status).toBe("draft");
    expect(service.create(id, "本地的新小记", actor).id).toBe(id);
    expect(service.listPublic().items.length).toBe(before);
    expect(() => service.publish(id, created.version, "not-an-owner")).toThrow();
  });
  it("保存不会修改公开快照，过期版本409不覆盖，撤回与重发保留时间", () => {
    const service = momentService(context);
    let item = service.create(randomUUID(), "公开的第一版", actor);
    item = service.publish(item.id, item.version, actor);
    const originalTime = item.publishedAt;
    const stale = item.version;
    item = service.save(item.id, "仅后台可见的第二版", item.version, actor);
    expect(item.status).toBe("changed");
    expect(service.listPublic().items.find(row => row.id === item.id)?.text).toBe("公开的第一版");
    expect(() => service.save(item.id, "过期编辑不能覆盖", stale, actor)).toThrow("另一个窗口更新");
    expect(service.get(item.id).text).toBe("仅后台可见的第二版");
    item = service.unpublish(item.id, item.version, actor);
    expect(item.status).toBe("withdrawn");
    expect(service.listPublic().items.some(row => row.id === item.id)).toBe(false);
    item = service.publish(item.id, item.version, actor);
    expect(item.publishedAt).toBe(originalTime);
    expect(service.listPublic().items.find(row => row.id === item.id)?.text).toBe("仅后台可见的第二版");
  });
  it("拒绝空文字发布、超限文本及无效游标", () => {
    const service = momentService(context);
    const empty = service.create(randomUUID(), "", actor);
    expect(() => service.publish(empty.id, empty.version, actor)).toThrow("请填写");
    expect(() => service.save(empty.id, "x".repeat(5001), empty.version, actor)).toThrow();
    expect(() => parseMomentCursor("not-a-valid-cursor")).toThrow("游标无效");
    expect(() => parseMomentCursor("a".repeat(201))).toThrow();
  });
  it("时间相同的小记按时间+ID游标追加不重不漏", () => {
    const service = momentService(context);
    const ids: string[] = Array.from({ length: 15 }, () => randomUUID());
    const at = new Date();
    for (const id of ids) { const item = service.create(id, `同一时刻 ${id}`, actor); service.publish(id, item.version, actor); context.db.update(moments).set({ publishedAt: at }).where(eq(moments.id, id)).run(); }
    const seen: string[] = [];
    let cursor = "";
    do { const page = service.listPublic(cursor, 4); seen.push(...page.items.map(item => item.id)); cursor = page.nextCursor ?? ""; } while (cursor);
    expect(new Set(seen).size).toBe(seen.length);
    expect(ids.every(id => seen.includes(id))).toBe(true);
    const sequence = seen.filter(id => ids.includes(id));
    expect(sequence).toEqual([...ids].sort().reverse());
  });
});

describe("站点设置与分类标签", () => {
  it("默认设置仅已知品牌，保存有乐观锁，不写示例文章", () => {
    const before = readSettings(context);
    expect(before.version).toBe(0); expect(before.values.title).toBe("Limpid.Ink");
    expect(articleService(context).listPublicPosts(parseArchive(new URLSearchParams())).total).toBe(0);
    const result = saveSettings({ ...before.values, title: "真实站点", aboutMarkdown: "关于内容来自持久化", homePinnedCount: 2 }, 0, actor, context);
    expect(result.version).toBe(1);
    expect(readSettings(context).values.aboutMarkdown).toBe("关于内容来自持久化");
    expect(() => saveSettings(before.values, 0, actor, context)).toThrow("另一个窗口更新");
    expect(readSettings(context).values.title).toBe("真实站点");
    expect(() => saveSettings({ ...before.values, homeRecentCount: 999 }, result.version, actor, context)).toThrow();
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
    // The drawer lists the articles that use it and where: the public version first.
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
    context.sqlite.close(); context = openDatabase(filename);
    expect(readSettings(context).values.title).toBe("真实站点");
    expect(momentService(context).listPublic().items.length).toBeGreaterThan(0);
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", "import Database from 'better-sqlite3'; const db=new Database(process.argv[1],{readonly:true}); console.log(JSON.stringify({settings:db.prepare('SELECT COUNT(*) AS n FROM site_settings').get().n,moments:db.prepare('SELECT COUNT(*) AS n FROM moments WHERE public_text IS NOT NULL').get().n})); db.close();", filename], { cwd: process.cwd(), encoding: "utf8" });
    expect(child.status).toBe(0); expect(JSON.parse(child.stdout).settings).toBe(1); expect(JSON.parse(child.stdout).moments).toBeGreaterThan(0);
  });
});
