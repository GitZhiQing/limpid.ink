/**
 * Builds a throwaway demo site for README screenshots and icon checks: a fresh SQLite under
 * .test-data/brand-demo with a few sample posts and moments, served on 127.0.0.1:3200.
 * Nothing touches data/ or the developer's accounts.
 *
 *   npx tsx scripts/brand/demo.mts seed     create the demo database and admin
 *   npx tsx scripts/brand/demo.mts env      print the environment used to serve it
 */
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { openDatabase, applyMigrations } from "../../src/server/db";
import { initializeAdmin } from "../../src/server/admin-account";
import { articleService } from "../../src/server/articles";
import { momentService } from "../../src/server/moments";
import { createTaxonomy } from "../../src/server/taxonomy";
import { draftValues } from "../../src/lib/content";

const root = path.resolve(".test-data", "brand-demo");
const stateFile = path.join(root, "state.json");
type State = { email: string; password: string; secret: string; database: string };

function state(): State {
  if (existsSync(stateFile)) return JSON.parse(readFileSync(stateFile, "utf8"));
  mkdirSync(root, { recursive: true });
  const value = { email: `owner-${randomUUID().slice(0, 8)}@example.test`, password: randomBytes(18).toString("base64url"), secret: randomBytes(48).toString("base64url"), database: path.join(root, "data", "blog.sqlite") };
  writeFileSync(stateFile, JSON.stringify(value, null, 2));
  return value;
}

const posts = [
  { title: "把博客放回一个 SQLite 文件里", slug: "one-sqlite-file", category: "写作", tags: ["工具", "自托管"], pinned: true, days: 2,
    markdown: "写博客最怕的不是没东西写，而是三年后发现内容散落在四个平台、两种格式和一个过期的数据库里。\n\n所以这次的约束很简单：**所有内容都在一个 SQLite 文件和一个图片目录里**。备份就是复制这两样东西，迁移就是把它们搬到另一台机器。\n\n## 为什么不用托管 CMS\n\n托管服务替你做了很多事，也替你做了很多决定。一个人写字，用不上工作流、权限组和插件市场，反而要为它们的升级和价格变化负责。\n\n```ts\n// 一次完整备份：数据库在线快照 + 全部原图 + 有效配置\nawait backups.create();\n```\n\n剩下的，交给时间。" },
  { title: "中文排版里的标点挤压", slug: "cjk-punctuation", category: "设计", tags: ["排版"], days: 6,
    markdown: "中文和英文混排时，最容易被忽略的是引号和省略号。“ ” ‘ ’ … — 这几个字符中英文共用同一个码位，字体栈里谁排在前面，就按谁的样子画。\n\n本站的做法是在字体栈最前面放一个只覆盖这六个码位的 Noto 子集，让它们永远按全角显示。" },
  { title: "给自己写的后台，也要有好的空状态", slug: "empty-states", category: "设计", tags: ["界面"], days: 11,
    markdown: "后台只有一个用户，很容易把空状态当成边角料。可第一次打开时看到的，恰恰就是空状态。" },
  { title: "Markdown 里的图片说明", slug: "image-captions", category: "写作", tags: ["Markdown"], days: 19,
    markdown: "图片的描述写给读屏软件，图注写给读者。两者经常被混为一谈。" },
  { title: "备份要能恢复，才算备份", slug: "restore-or-it-did-not-happen", category: "工具", tags: ["自托管", "备份"], days: 27,
    markdown: "没有恢复演练的备份，只是一份让人安心的文件。" },
  { title: "一年的小记", slug: "a-year-of-notes", category: "随笔", tags: [], days: 41,
    markdown: "短一点的想法，放在小记里。" }
];
const moments = [
  "傍晚换了新的编辑器字体，突然觉得之前写的东西都好读了一点。",
  "今天把归档页的筛选改成了 URL 参数，复制链接给朋友，打开就是同一个结果。",
  "备份恢复演练做完了：从一份三周前的备份里，完整找回了一篇误删的草稿。"
];

const slugs: Record<string, string> = { 写作: "writing", 设计: "design", 工具: "tools", 随笔: "essays", 自托管: "self-hosting", 排版: "typography", 界面: "interface", Markdown: "markdown", 备份: "backups" };
async function seed() {
  const value = state();
  if (existsSync(value.database)) { console.log("演示数据库已存在：", value.database); return; }
  mkdirSync(path.dirname(value.database), { recursive: true });
  const context = openDatabase(value.database);
  try {
    applyMigrations(context);
    const actor = await initializeAdmin(context, { email: value.email, password: value.password });
    const categories = new Map<string, string>(), tags = new Map<string, string>();
    for (const post of posts) {
      if (!categories.has(post.category)) categories.set(post.category, (createTaxonomy({ kind: "category", name: post.category, slug: slugs[post.category] }, context, actor)).id);
      for (const tag of post.tags) if (!tags.has(tag)) tags.set(tag, (createTaxonomy({ kind: "tag", name: tag, slug: slugs[tag] }, context, actor)).id);
    }
    const articles = articleService(context);
    for (const post of [...posts].reverse()) {
      let article = articles.createArticle(actor);
      const publishedAt = new Date(Date.now() - post.days * 86400000).toISOString();
      article = articles.saveDraft(article.id, { ...draftValues(article.draft), title: post.title, slug: post.slug, markdown: post.markdown, categoryId: categories.get(post.category)!, tagIds: post.tags.map(tag => tags.get(tag)!), pinned: !!post.pinned, publishedAt }, article.version, actor);
      articles.publish(article.id, article.draft.id, article.version, actor);
      // Demo only: the public "updated" date follows the publish date, so the lists show a spread of days.
      context.sqlite.prepare("UPDATE articles SET public_updated_at = ? WHERE id = ?").run(Date.parse(publishedAt), article.id);
    }
    const notes = momentService(context);
    for (const text of moments) { const id = randomUUID(); const created = notes.create(id, text, actor); notes.publish(id, created.version, actor); }
    // One unpublished draft, so the admin list shows more than one status.
    const draft = articles.createArticle(actor);
    articles.saveDraft(draft.id, { ...draftValues(draft.draft), title: "关于“慢”的几种写法", markdown: "还在写。" }, draft.version, actor);
    console.log("演示数据库已创建：", value.database);
  } finally { context.sqlite.close(); }
}

const command = process.argv[2];
if (command === "seed") await seed();
else if (command === "env") { const value = state(); console.log(JSON.stringify({ DATABASE_PATH: value.database, AUTH_SECRET: value.secret, APP_URL: "http://127.0.0.1:3200", BACKUP_ROOT: path.join(root, "backups"), RESTORE_ROOT: path.join(root, "restore-checks"), email: value.email, password: value.password })); }
else { console.error("用法：tsx scripts/brand/demo.mts seed|env"); process.exitCode = 1; }
