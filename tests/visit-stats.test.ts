/// <reference types="vitest/globals" />
import { randomBytes, randomUUID } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { draftValues } from "../src/lib/content";
import { initializeAdmin } from "../src/server/admin-account";
import { articleService } from "../src/server/articles";
import { applyMigrations, openDatabase, type DatabaseContext } from "../src/server/db";
import { momentService } from "../src/server/moments";
import { readSettings, saveSettings } from "../src/server/settings";
import { recordView, setViewRecording, visitStats } from "../src/server/visit-stats";
import { scratch } from "./support/scratch";

let context: DatabaseContext, owner: string;
beforeEach(async () => {
  context = openDatabase(path.join(scratch("visits"), "blog.sqlite"));
  applyMigrations(context);
  owner = await initializeAdmin(context, { email: "owner@example.test", password: randomBytes(24).toString("base64url") });
});
afterEach(() => context.sqlite.close());

const home = { type: "home" };
function toggle(pageViews: boolean) {
  const { values, version } = readSettings(context);
  return saveSettings({ ...values, pageViews }, version, owner, context);
}

it("默认不统计；开关与设置版本一起提交，同日重开不清空也不重复计数", () => {
  expect(readSettings(context).values.pageViews).toBe(false);
  recordView(home, "reader", context);
  recordView(home, "owner", context);
  expect(visitStats(context)).toMatchObject({ enabled: false, started: null, days: [] });
  const enabled = toggle(true);
  expect(() => saveSettings({ ...enabled.values, pageViews: false }, 0, owner, context)).toThrow("另一个窗口");
  expect(visitStats(context).days.at(-1)?.total).toBe(0);
  recordView(home, "reader", context);
  recordView(home, "owner", context);
  toggle(false);
  recordView(home, "reader", context);
  recordView(home, "owner", context);
  expect(visitStats(context).enabled).toBe(false);
  toggle(true);
  recordView(home, "reader", context);
  recordView(home, "owner", context);
  expect(context.sqlite.prepare("SELECT page_type, page_id, visitor, views FROM page_views_daily ORDER BY visitor DESC").all()).toEqual([
    { page_type: "home", page_id: "home", visitor: "reader", views: 2 },
    { page_type: "home", page_id: "home", visitor: "owner", views: 2 }
  ]);
  expect(visitStats(context).days.at(-1)).toMatchObject({ total: 2, articles: 0, owner: 2 });
  expect(() => recordView({ ...home, views: 2 }, "reader", context)).toThrow();
  expect(() => recordView({ type: "admin" }, "reader", context)).toThrow();
  expect(() => recordView({ ...home, visitor: "owner" }, "reader", context)).toThrow();
});

it("按北京时间跨天，空白日期与零次分开，重开保留首次日期及停用区间", () => {
  const start = new Date("2026-11-30T15:59:59Z"), end = new Date("2026-12-01T16:00:00Z");
  const now = new Date("2026-12-05T12:00:00+08:00");
  setViewRecording(context, true, start);
  recordView(home, "reader", context, start);
  recordView({ type: "archive" }, "reader", context, new Date("2026-11-30T16:00:00Z"));
  recordView(home, "owner", context, new Date("2026-12-01T04:00:00Z"));
  setViewRecording(context, false, end);
  recordView(home, "owner", context, new Date("2026-12-03T04:00:00Z"));
  setViewRecording(context, true, now);
  const stats = visitStats(context, now);
  expect(stats.started).toBe("2026-11-30");
  expect(stats.days).toHaveLength(30);
  expect(stats.days.slice(-7).map(d => d.total)).toEqual([null, 1, 1, 0, null, null, 0]);
  expect(stats.days.slice(-7).map(d => d.owner)).toEqual([null, 0, 1, 0, null, null, 0]);
});

it("单条小记只计公开且未回收的内容，列表单独计数", () => {
  toggle(true);
  const service = momentService(context);
  const visible = randomUUID(), hidden = randomUUID();
  service.create({ id: visible, text: "公开" }, owner);
  service.create({ id: hidden, text: "仅自己可见", visibility: "private" }, owner);
  recordView({ type: "moments" }, "reader", context);
  for (const id of [visible, hidden, randomUUID()]) recordView({ type: "moment", id }, "reader", context);
  recordView({ type: "moment", id: visible }, "owner", context);
  recordView({ type: "moment", id: hidden }, "owner", context);
  context.sqlite.prepare("UPDATE moments SET deleted_at = ? WHERE id = ?").run(Date.now(), visible);
  recordView({ type: "moment", id: visible }, "reader", context);
  recordView({ type: "moment", id: visible }, "owner", context);
  expect(visitStats(context).days.at(-1)).toMatchObject({ total: 2, articles: 0, owner: 1 });
});

it("按文章 ID 合并改名前后的浏览量，不读草稿标题，不计撤回、旧址和不存在的文章", () => {
  toggle(true);
  const service = articleService(context);
  let post = service.createArticle(owner);
  const view = (slug: string) => recordView({ type: "article", slug }, "reader", context);
  const edit = (slug: string, title: string) => {
    post = service.saveDraft(post.id, { ...draftValues(post.draft), slug, title, markdown: "正文" }, post.version, owner, "manual");
  };
  edit("before", "旧标题"); view("before");
  post = service.publish(post.id, post.draft.id, post.version, owner);
  view("before");
  edit("after", "公开标题");
  post = service.publish(post.id, post.draft.id, post.version, owner);
  edit("after", "未发布的标题");
  view("before"); view("after"); view("missing");
  expect(visitStats(context).popular[7]).toEqual([{ title: "公开标题", slug: "after", views: 2 }]);
  service.unpublish(post.id, post.version, owner);
  view("after");
  expect(visitStats(context).days.at(-1)).toMatchObject({ total: 2, articles: 2, popular: [] });
});

it("近七天和近三十天分别汇总再取前五，不从每日前五拼出排行榜", () => {
  const service = articleService(context);
  const today = new Date("2026-12-15T12:00:00+08:00");
  setViewRecording(context, true, new Date("2026-11-01T00:00:00+08:00"));
  const add = context.sqlite.prepare("INSERT INTO page_views_daily (day, page_type, page_id, visitor, views) VALUES (?, 'article', ?, ?, ?)");
  for (let i = 0; i < 7; i++) {
    let post = service.createArticle(owner);
    post = service.saveDraft(post.id, { ...draftValues(post.draft), title: `文章${i}`, markdown: "正文" }, post.version, owner);
    service.publish(post.id, post.draft.id, post.version, owner);
    add.run("2026-12-15", post.id, "reader", i + 1);
    if (!i) { add.run("2026-12-09", post.id, "reader", 10); add.run("2026-11-15", post.id, "reader", 100); }
    if (i === 1) add.run("2026-11-16", post.id, "reader", 20);
    if (i === 2) add.run("2026-12-15", post.id, "owner", 999);
  }
  const stats = visitStats(context, today);
  expect(stats.days.at(-1)).toMatchObject({ total: 28, articles: 28, owner: 999 });
  expect(stats.days.at(-1)?.popular.map(p => p.views)).toEqual([7, 6, 5, 4, 3]);
  expect(stats.popular[7].map(p => p.views)).toEqual([11, 7, 6, 5, 4]);
  expect(stats.popular[30].map(p => p.views)).toEqual([22, 11, 7, 6, 5]);
});

it("作者访问与读者访问分开累计，不计入读者统计和热门文章", () => {
  const service = articleService(context);
  let post = service.createArticle(owner);
  post = service.saveDraft(post.id, { ...draftValues(post.draft), title: "读者文章", slug: "mixed", markdown: "正文" }, post.version, owner);
  service.publish(post.id, post.draft.id, post.version, owner);
  toggle(true);
  recordView(home, "reader", context);
  recordView(home, "reader", context);
  recordView({ type: "article", slug: "mixed" }, "reader", context);
  for (let i = 0; i < 3; i++) recordView(home, "owner", context);
  for (let i = 0; i < 4; i++) recordView({ type: "article", slug: "mixed" }, "owner", context);
  let stats = visitStats(context);
  expect(stats.days.at(-1)).toMatchObject({ total: 3, articles: 1, owner: 7 });
  expect(stats.popular[7]).toEqual([{ title: "读者文章", slug: "mixed", views: 1 }]);

  const privateId = randomUUID();
  momentService(context).create({ id: privateId, text: "私密", visibility: "private" }, owner);
  recordView({ type: "moment", id: privateId }, "owner", context);
  recordView({ type: "article", slug: "missing" }, "owner", context);
  expect(visitStats(context).days.at(-1)).toMatchObject({ total: 3, articles: 1, owner: 7 });

  toggle(false);
  recordView(home, "reader", context);
  recordView(home, "owner", context);
  expect(visitStats(context).days.at(-1)).toMatchObject({ total: 3, articles: 1, owner: 7 });
  toggle(true);
  recordView(home, "reader", context);
  recordView(home, "owner", context);
  stats = visitStats(context);
  expect(stats.days.at(-1)).toMatchObject({ total: 4, articles: 1, owner: 8 });
  expect(stats.popular[7]).toEqual([{ title: "读者文章", slug: "mixed", views: 1 }]);
});

it("迁移 0013：已有浏览量保留为读者访问", () => {
  const folder = scratch("before-owner-visits");
  const journal = JSON.parse(readFileSync(path.resolve("drizzle/meta/_journal.json"), "utf8"));
  journal.entries = journal.entries.filter((entry: { idx: number }) => entry.idx < 13);
  mkdirSync(path.join(folder, "meta"));
  writeFileSync(path.join(folder, "meta/_journal.json"), JSON.stringify(journal));
  for (const { tag } of journal.entries) copyFileSync(path.resolve(`drizzle/${tag}.sql`), path.join(folder, `${tag}.sql`));
  const old = openDatabase(path.join(folder, "existing.sqlite"));
  try {
    applyMigrations(old, folder);
    old.sqlite.prepare("INSERT INTO page_views_daily (day, page_type, page_id, views) VALUES ('2026-12-15', 'home', 'home', 3)").run();
    old.sqlite.prepare("INSERT INTO page_views_daily (day, page_type, page_id, views) VALUES ('2026-12-15', 'article', 'post-id', 2)").run();
    applyMigrations(old);
    applyMigrations(old);
    expect(old.sqlite.prepare("SELECT day, page_type, page_id, visitor, views FROM page_views_daily ORDER BY page_type").all()).toEqual([
      { day: "2026-12-15", page_type: "article", page_id: "post-id", visitor: "reader", views: 2 },
      { day: "2026-12-15", page_type: "home", page_id: "home", visitor: "reader", views: 3 }
    ]);
    expect(() => old.sqlite.prepare("INSERT INTO page_views_daily (day, page_type, page_id, visitor, views) VALUES ('2026-12-15', 'home', 'home', 'admin', 1)").run()).toThrow();
  } finally { old.sqlite.close(); }
});
