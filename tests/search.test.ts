/// <reference types="vitest/globals" />
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { openDatabase, applyMigrations, type DatabaseContext } from "../src/server/db";
import { initializeAdmin } from "../src/server/admin-account";
import { articleService } from "../src/server/articles";
import { momentService } from "../src/server/moments";
import { createTaxonomy } from "../src/server/taxonomy";
import { mediaService } from "../src/server/media";
import { searchAdmin } from "../src/server/search";
import { draftValues } from "../src/lib/content";
import { SEARCH_LIMIT } from "../src/lib/search";

let context: DatabaseContext;
let owner: string;
const root = path.resolve(".test-data");
const ids: Record<string, string> = {};
beforeAll(async () => {
  if (!existsSync(root)) mkdirSync(root);
  context = openDatabase(path.join(mkdtempSync(path.join(root, "search-")), "blog.sqlite")); applyMigrations(context);
  owner = await initializeAdmin(context, { email: `owner-${randomBytes(6).toString("hex")}@example.test`, password: randomBytes(24).toString("base64url") });
  const articles = articleService(context);
  const write = (title: string, slug: string, markdown: string) => {
    const created = articles.createArticle(owner);
    return articles.saveDraft(created.id, { ...draftValues(created.draft), title, slug, markdown }, created.version, owner);
  };
  ids.titled = write("把博客放回 SQLite", "back-to-sqlite", "正文里没有那个词。").id;
  ids.body = write("另一篇", "another", `${"很长的开头。".repeat(20)}这里提到了备份目录。${"结尾。".repeat(20)}`).id;
  ids.percent = write("百分之百 100% 和 a_b", "percent", "特殊字符").id;
  const recycled = write("回收站里的备份文章", "recycled-backup", "备份");
  articles.recycle(recycled.id, recycled.version, owner);
  ids.recycled = recycled.id;
  ids.moment = momentService(context).create(randomUUID(), "今天整理了一下备份脚本。", owner).id;
  ids.category = createTaxonomy({ kind: "category", name: "技术", slug: "tech" }, context, owner).id;
  ids.tag = createTaxonomy({ kind: "tag", name: "自托管", slug: "self-hosting" }, context, owner).id;
  const png = await sharp({ create: { width: 40, height: 30, channels: 3, background: { r: 120, g: 120, b: 120 } } }).png().toBuffer();
  const image = await mediaService(context).upload({ id: randomUUID(), name: "备份目录截图.png", type: "image/png", bytes: png }, owner);
  ids.media = image.id;
});
afterAll(() => context.sqlite.close());

describe("后台搜索", () => {
  it("空关键词什么也不返回", () => {
    expect(searchAdmin("   ", owner, context)).toEqual({ query: "", articles: [], moments: [], categories: [], tags: [], media: [] });
  });
  it("按标题、正文、小记、图片文件名一起找到，回收站里的文章不出现", () => {
    const result = searchAdmin("备份", owner, context);
    expect(result.articles.map(item => item.id)).toEqual([ids.body]);
    expect(result.articles[0].detail).toContain("备份目录");
    expect(result.articles[0].detail.length).toBeLessThanOrEqual(40);
    expect(result.articles[0].href).toBe(`/admin/posts/${ids.body}/edit`);
    expect(result.moments.map(item => item.id)).toEqual([ids.moment]);
    expect(result.moments[0].href).toBe(`/admin/moments?item=moment:${ids.moment}`);
    expect(result.media.map(item => item.id)).toEqual([ids.media]);
  });
  it("标题命中排在前面，并显示网址", () => {
    const result = searchAdmin("sqlite", owner, context);
    expect(result.articles[0]).toMatchObject({ id: ids.titled, title: "把博客放回 SQLite", detail: "/posts/back-to-sqlite" });
  });
  it("分类、标签按名称或网址名找到", () => {
    expect(searchAdmin("技术", owner, context).categories).toEqual([{ id: ids.category, title: "技术", detail: "tech", href: `/admin/taxonomy?item=category:${ids.category}` }]);
    expect(searchAdmin("hosting", owner, context).tags).toEqual([{ id: ids.tag, title: "#自托管", detail: "self-hosting", href: `/admin/taxonomy?item=tag:${ids.tag}` }]);
  });
  it("% 和 _ 按字面匹配", () => {
    expect(searchAdmin("100%", owner, context).articles.map(item => item.id)).toEqual([ids.percent]);
    expect(searchAdmin("a_b", owner, context).articles.map(item => item.id)).toEqual([ids.percent]);
    expect(searchAdmin("%", owner, context).articles.map(item => item.id)).toEqual([ids.percent]);
  });
  it("每类最多返回固定条数，关键词有长度上限", () => {
    const result = searchAdmin("的", owner, context);
    for (const list of [result.articles, result.moments, result.categories, result.tags, result.media]) expect(list.length).toBeLessThanOrEqual(SEARCH_LIMIT);
    expect(searchAdmin("字".repeat(500), owner, context).query.length).toBe(100);
  });
  it("不是博主时拒绝", () => {
    expect(() => searchAdmin("备份", "someone-else", context)).toThrow(expect.objectContaining({ status: 403 }));
  });
});
