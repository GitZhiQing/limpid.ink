/// <reference types="vitest/globals" />
import { randomBytes, randomUUID } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { draftValues } from "../src/lib/content";
import { initializeAdmin } from "../src/server/admin-account";
import { articleService } from "../src/server/articles";
import { renderComment } from "../src/server/comment-markdown";
import { commentService } from "../src/server/comments";
import { applyMigrations, openDatabase, type DatabaseContext } from "../src/server/db";
import { readSettings, saveSettings } from "../src/server/settings";
import { purgeTrash } from "../src/server/trash";
import { scratch } from "./support/scratch";

let context: DatabaseContext, owner: string;
let posts: ReturnType<typeof articleService>, comments: ReturnType<typeof commentService>;
const a = "visitor-a", b = "visitor-b";
beforeEach(async () => {
  context = openDatabase(path.join(scratch("comments"), "blog.sqlite"));
  applyMigrations(context);
  owner = await initializeAdmin(context, { email: "owner@example.test", password: randomBytes(24).toString("base64url") });
  posts = articleService(context); comments = commentService(context);
});
afterEach(() => context.sqlite.close());
function toggle(commentsEnabled: boolean) {
  const { values, version } = readSettings(context);
  saveSettings({ ...values, commentsEnabled }, version, owner, context);
}
function publish(slug: string) {
  const post = posts.createArticle(owner);
  const saved = posts.saveDraft(post.id, { ...draftValues(post.draft), title: slug, slug, markdown: "正文" }, post.version, owner, "manual");
  return posts.publish(saved.id, saved.draft.id, saved.version, owner);
}

it("迁移 0012：已有文章保留原版本，允许随全站开关启用评论，但不会自动开放", () => {
  const folder = scratch("before-comments");
  const journal = JSON.parse(readFileSync(path.resolve("drizzle/meta/_journal.json"), "utf8"));
  journal.entries = journal.entries.filter((entry: { idx: number }) => entry.idx < 12);
  mkdirSync(path.join(folder, "meta"));
  writeFileSync(path.join(folder, "meta/_journal.json"), JSON.stringify(journal));
  for (const { tag } of journal.entries) copyFileSync(path.resolve(`drizzle/${tag}.sql`), path.join(folder, `${tag}.sql`));
  const old = openDatabase(path.join(folder, "existing.sqlite"));
  try {
    applyMigrations(old, folder);
    const id = randomUUID();
    old.sqlite.prepare("INSERT INTO articles (id, slug, draft_slug, version, created_at) VALUES (?, 'older', 'older', 3, ?)").run(id, Date.now());
    applyMigrations(old);
    applyMigrations(old);
    expect(old.sqlite.prepare("SELECT id, slug, version, comments_enabled FROM articles").get()).toEqual({ id, slug: "older", version: 3, comments_enabled: 1 });
    expect(readSettings(old).values.commentsEnabled).toBe(false);
    expect(old.sqlite.prepare("SELECT count(*) AS n FROM comments").get()).toEqual({ n: 0 });
  } finally { old.sqlite.close(); }
});

it("全站开关优先，保留单篇选择；文章撤回、彻底删除与评论同步", async () => {
  const post = publish("first"); publish("second");
  expect(readSettings(context).values.commentsEnabled).toBe(false);
  expect(post.commentsEnabled).toBe(true);
  expect(() => comments.create(post.slug, { name: "读者", markdown: "未开启" }, a)).toThrow("评论已关闭");
  toggle(true);
  const { id } = comments.create(post.slug, { name: "读者", markdown: "原文" }, a);
  comments.create(post.slug, { name: "读者", markdown: "回复", parentId: id }, b);
  comments.setArticleEnabled(post.id, false, owner);
  toggle(false); toggle(true);
  expect(posts.getAdminArticle(post.id)).toMatchObject({ version: post.version, commentsEnabled: false });
  expect(() => comments.list(post.slug, a)).toThrow("评论已关闭");
  expect(() => comments.setVisibility(post.slug, { id, visibility: "private" }, a)).toThrow("评论已关闭");
  expect(() => comments.create(post.slug, { name: "读者", markdown: "已关闭" }, b)).toThrow("评论已关闭");
  expect(comments.list("second", null).total).toBe(0);
  comments.setArticleEnabled(post.id, true, owner);
  expect(comments.list(post.slug, null).total).toBe(2);
  const withdrawn = posts.unpublish(post.id, post.version, owner);
  expect(() => comments.list(post.slug, a)).toThrow("尚未公开");
  expect(() => comments.create(post.slug, { name: "读者", markdown: "已撤回" }, a)).toThrow("尚未公开");
  const recycled = posts.recycle(post.id, withdrawn.version, owner);
  expect(comments.manage(owner).total).toBe(2);
  await purgeTrash({ confirm: true, items: [{ id: post.id, kind: "article", expectedVersion: recycled.version }] }, owner, context);
  expect(comments.manage(owner).total).toBe(0);
  expect(context.sqlite.pragma("foreign_key_check")).toEqual([]);
});

it("评论和引用按当前权限读取，名字相同不能代替作者身份，跨文章不允许回复", () => {
  toggle(true); publish("first"); publish("second");
  const { id } = comments.create("first", { name: "某位读者", markdown: "只给作者", visibility: "private" }, a);
  expect(comments.list("first", a).items[0]).toMatchObject({ mine: true, visibility: "private" });
  expect(comments.list("first", b)).toMatchObject({ total: 0, items: [] });
  expect(comments.manage(owner, "private").items[0].markdown).toBe("只给作者");
  expect(() => comments.moderate({ id, action: "pin" }, owner)).toThrow("只能置顶");
  const reply = { name: "同学", markdown: "我也认为", parentId: id };
  expect(() => comments.create("first", reply, b)).toThrow("不可用");
  for (const author of [null, b]) expect(() => comments.setVisibility("first", { id, visibility: "public" }, author)).toThrow("归属");
  comments.setVisibility("first", { id, visibility: "public" }, a);
  expect(() => comments.create("second", reply, b)).toThrow("不可用");
  expect(() => comments.setVisibility("second", { id, visibility: "private" }, a)).toThrow("归属");
  const child = comments.create("first", reply, b);
  expect(comments.list("first", b).items.find(item => item.id === child.id)?.replyTo).toEqual({ name: "某位读者", excerpt: "只给作者" });
  comments.moderate({ id, action: "pin" }, owner);
  expect(comments.list("first", b).items[0]).toMatchObject({ id, mine: false, pinned: true });
  comments.setVisibility("first", { id, visibility: "private" }, a);
  const reader = comments.list("first", b);
  expect(reader).toMatchObject({ total: 1, items: [{ id: child.id, visibility: "public", replyTo: null }] });
  expect(JSON.stringify(reader)).not.toMatch(/某位读者|只给作者|authorHash|visitor-a|visitor-b/);
  expect(comments.manage(owner).counts).toEqual({ all: 2, public: 1, private: 1, hidden: 0, pinned: 0 });
  expect(JSON.stringify(comments.manage(owner))).not.toContain("authorHash");
});

it("隐藏和删除不泄露原评论、不误删回复，也不会把私密评论改为公开", () => {
  toggle(true); publish("first");
  const { id } = comments.create("first", { name: "读者", markdown: "原评论" }, a);
  comments.create("first", { name: "读者", markdown: "回应", parentId: id }, b);
  expect(() => comments.manage(b)).toThrow("权限");
  expect(() => comments.moderate({ id, action: "delete" }, b)).toThrow("权限");
  comments.moderate({ id, action: "pin" }, owner);
  comments.moderate({ id, action: "hide" }, owner);
  expect(comments.manage(owner, "hidden").items[0].pinned).toBe(false);
  expect(comments.list("first", a)).toMatchObject({ total: 1, items: [{ replyTo: null }] });
  expect(() => comments.create("first", { name: "读者", markdown: "再回复", parentId: id }, b)).toThrow("不可用");
  expect(() => comments.setVisibility("first", { id, visibility: "public" }, a)).toThrow("不可用");
  comments.moderate({ id, action: "show" }, owner);
  comments.setVisibility("first", { id, visibility: "private" }, a);
  comments.moderate({ id, action: "hide" }, owner);
  comments.moderate({ id, action: "show" }, owner);
  expect(comments.list("first", null).total).toBe(1);
  comments.moderate({ id, action: "delete" }, owner);
  expect(comments.manage(owner)).toMatchObject({ total: 1, items: [{ markdown: "回应", replyTo: null }] });
  expect(context.sqlite.prepare("SELECT parent_id FROM comments").get()).toEqual({ parent_id: null });
});

it("分页按可见范围计数，置顶与取消置顶均生效", () => {
  toggle(true); publish("first");
  const { id } = comments.create("first", { name: "读者", markdown: "最早" }, a);
  for (let i = 1; i <= 20; i++) comments.create("first", { name: "读者", markdown: String(i) }, b);
  comments.moderate({ id, action: "pin" }, owner);
  const first = comments.list("first", null);
  expect(first.items[0].id).toBe(id);
  const second = comments.list("first", null, 2);
  expect(second.items).toHaveLength(1);
  expect(new Set([...first.items, ...second.items].map(item => item.id)).size).toBe(21);
  comments.moderate({ id, action: "unpin" }, owner);
  expect(comments.manage(owner, "pinned").total).toBe(0);
  expect(comments.manage(owner, "all", 2).items).toHaveLength(1);
  comments.setVisibility("first", { id, visibility: "private" }, a);
  expect(comments.list("first", null).pages).toBe(1);
  expect(comments.list("first", a).pages).toBe(2);
});

it("评论昵称必填，网站只接受 http(s) 链接并随评论返回", () => {
  toggle(true); publish("first");
  expect(() => comments.create("first", { markdown: "没有昵称" }, a)).toThrow("请填写昵称");
  for (const website of ["javascript:alert(1)", "data:text/html,x", "ftp://example.test/me", "https://user:pass@example.test"]) {
    expect(() => comments.create("first", { name: "读者", website, markdown: "坏链接" }, a)).toThrow("网站链接");
  }
  const linked = comments.create("first", { name: "小叶", website: "https://example.test/me", markdown: "带链接" }, a);
  const plain = comments.create("first", { name: "小叶", markdown: "无链接" }, a);
  const items = comments.list("first", null).items;
  expect(items.find(item => item.id === linked.id)).toMatchObject({ website: "https://example.test/me" });
  expect(items.find(item => item.id === plain.id)?.website).toBeNull();
});

it("只允许基础 Markdown，拒绝 HTML、图片、附件字段和空评论", () => {
  const html = renderComment("**重点**和*斜体* `代码`\n\n> 引用\n\n- 第一项\n- 第二项\n\n```txt\n<示例>\n```");
  for (const tag of ["strong", "em", "code", "blockquote", "ul", "li", "pre"]) expect(html).toContain(`<${tag}>`);
  expect(html).not.toContain("<示例>");
  expect(html).not.toContain("class=");
  toggle(true); publish("first");
  for (const markdown of ["  ", "- ", "![图](/media/1)", "![图][1]\n\n[1]: /media/1", "<img src='example.png'>", "[附件](file.pdf)", "文字".repeat(1001)]) {
    expect(() => comments.create("first", { name: "读者", markdown }, a)).toThrow();
  }
  expect(() => comments.create("first", { name: "读者", markdown: "附件", files: ["file.pdf"] }, a)).toThrow();
  expect(comments.list("first", a).total).toBe(0);
});
