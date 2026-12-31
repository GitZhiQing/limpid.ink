/**
 * Rebuilds the local development preview content (data/development/blog.sqlite) with a full set of
 * articles, moments, media, comments, sessions and statistics for exercising the UI. The development
 * owner, credentials and valid login sessions are kept, so the running preview stays signed in.
 *
 *   npm run preview:seed
 */
import { config as loadEnvironment } from "dotenv";
import { randomBytes, randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { readConfig } from "../src/server/config";
import { applyMigrations, openDatabase, type DatabaseContext } from "../src/server/db";
import { articleService } from "../src/server/articles";
import { momentService } from "../src/server/moments";
import { commentService } from "../src/server/comments";
import { mediaService, uploadsRoot } from "../src/server/media";
import { taxonomyService, createTaxonomy } from "../src/server/taxonomy";
import { agentKeyService } from "../src/server/agent-keys";
import { saveSettings } from "../src/server/settings";
import { backupService } from "../src/server/backups";
import { localDay } from "../src/lib/date-format";
import { draftValues } from "../src/lib/content";
import { galleryColumns, imagesMarkdown, type MediaUse } from "../src/lib/media";

loadEnvironment({ path: ".env.development.local", override: true, quiet: true });
const config = readConfig();
if (!config.localDevelopment) throw new Error("preview:seed 只能用于本机开发模式（LIMPID_LOCAL_DEVELOPMENT=1）。");
const developmentRoot = path.resolve("data/development");
const relativeDatabase = path.relative(developmentRoot, config.databasePath);
if (!relativeDatabase || relativeDatabase.startsWith("..") || path.isAbsolute(relativeDatabase)) {
  throw new Error("preview:seed 只能重建 data/development/ 内的开发数据库。");
}

const now = Date.now();
const daysAgo = (days: number) => new Date(now - days * 86_400_000);

function clearContent(database: DatabaseContext) {
  const sqlite = database.sqlite;
  sqlite.transaction(() => {
    sqlite.exec(`
      DELETE FROM comments;
      DELETE FROM undo_actions;
      DELETE FROM audit_log;
      DELETE FROM moment_media;
      DELETE FROM moments;
      DELETE FROM settings_media;
      DELETE FROM revision_media;
      DELETE FROM revision_tags;
      DELETE FROM redirects;
      UPDATE articles SET draft_revision_id = NULL, published_revision_id = NULL;
      DELETE FROM article_revisions;
      DELETE FROM articles;
      DELETE FROM media_repairs;
      DELETE FROM media;
      UPDATE categories SET merged_into = NULL;
      DELETE FROM categories;
      UPDATE tags SET merged_into = NULL;
      DELETE FROM tags;
      DELETE FROM content_imports;
      DELETE FROM integrity_runs;
      DELETE FROM agent_keys;
      DELETE FROM page_views_daily;
      DELETE FROM page_view_periods;
      DELETE FROM site_settings;
      DELETE FROM rate_limits;
    `);
  }).immediate();
  rmSync(uploadsRoot(database), { recursive: true, force: true });
}

type ImageSpec = { key: string; name: string; width: number; height: number; format: "png" | "jpeg"; alt: string; caption: string; paste?: boolean; daysAgo: number; recycled?: boolean };
const imageSpecs: ImageSpec[] = [
  { key: "hero-sqlite", name: "桌面与笔记.png", width: 1600, height: 900, format: "png", alt: "桌面上的电脑、笔记本和一杯茶", caption: "所有内容都在一个文件和一个目录里", daysAgo: 2 },
  { key: "desk-notes", name: "书桌一角.png", width: 1200, height: 800, format: "png", alt: "书桌一侧的纸笔和台灯", caption: "写作从一张干净的桌面开始", daysAgo: 3 },
  { key: "gallery-light", name: "窗边的光.png", width: 1200, height: 800, format: "png", alt: "午后窗边落在地板上的光", caption: "窗边的光", daysAgo: 4 },
  { key: "gallery-rain", name: "雨后的街道.png", width: 900, height: 1200, format: "png", alt: "雨后湿润的街道和倒影", caption: "雨停之后", daysAgo: 4 },
  { key: "gallery-coffee", name: "咖啡与笔记.png", width: 1000, height: 1000, format: "png", alt: "一杯咖啡放在摊开的笔记本旁", caption: "今天的第二杯", daysAgo: 4 },
  { key: "scroll-diagram", name: "滚动容器示意.png", width: 1400, height: 800, format: "png", alt: "页头与内部滚动区域的抽象示意", caption: "页头留在外面，滚动发生在里面", daysAgo: 1 },
  { key: "scroll-columns", name: "阅读列对齐.png", width: 1200, height: 800, format: "png", alt: "对齐的阅读列与页头边界示意", caption: "短页面和长页面共用同一条轴线", daysAgo: 1 },
  { key: "type-punctuation", name: "标点挤压.png", width: 1200, height: 800, format: "png", alt: "中文引号与省略号的排印细节", caption: "全角标点也有自己的呼吸", daysAgo: 6 },
  { key: "type-quote", name: "竖排书页.png", width: 900, height: 1200, format: "png", alt: "摊开的书页与书签", caption: "字体是文字的衣服", daysAgo: 7 },
  { key: "backup-box", name: "备份盒子.png", width: 1400, height: 800, format: "png", alt: "整齐归档的备份盒与标签", caption: "备份要能恢复，才算备份", daysAgo: 10 },
  { key: "backup-restore", name: "恢复演练.png", width: 1200, height: 800, format: "png", alt: "从旧备份中找回文件的桌面", caption: "演练过的恢复流程", daysAgo: 11 },
  { key: "markdown-year", name: "一年的稿纸.png", width: 1200, height: 800, format: "png", alt: "叠放整齐的手稿与日期标签", caption: "写下来，时间就有了刻度", daysAgo: 14 },
  { key: "empty-state", name: "空白的页面.png", width: 1200, height: 800, format: "png", alt: "留白充足的空白界面草图", caption: "空状态也值得认真对待", daysAgo: 20 },
  { key: "moments-note", name: "小记便签.png", width: 1200, height: 800, format: "png", alt: "贴在墙上的几张便签", caption: "短一点的想法", daysAgo: 22 },
  { key: "deploy-terminal", name: "终端与咖啡.png", width: 1400, height: 800, format: "png", alt: "显示构建日志的终端窗口", caption: "一条命令，把新版本送上去", daysAgo: 27 },
  { key: "images-shelf", name: "相册与书架.png", width: 1200, height: 800, format: "png", alt: "摆着相册的书架", caption: "图片也要有退路", daysAgo: 34 },
  { key: "shelf-rain", name: "雨天的书架.png", width: 900, height: 1200, format: "png", alt: "雨天靠窗的书架", caption: "适合翻旧书的天气", daysAgo: 40 },
  { key: "sea-july", name: "七月的海.png", width: 1600, height: 900, format: "png", alt: "夏天傍晚的海面和远处的云", caption: "七月，去海边", daysAgo: 310 },
  { key: "window-afternoon", name: "午后的窗.png", width: 1200, height: 800, format: "png", alt: "午后阳光落在窗台上", caption: "下午四点", daysAgo: 400 },
  { key: "about-studio", name: "写字的地方.png", width: 1400, height: 800, format: "png", alt: "安静的书房一角", caption: "写字的地方", daysAgo: 60 },
  { key: "moment-rain", name: "小记-雨停.png", width: 1200, height: 800, format: "png", alt: "雨停后的窗外", caption: "雨停了", daysAgo: 0.2, paste: true },
  { key: "moment-coffee", name: "小记-咖啡.png", width: 900, height: 1200, format: "png", alt: "桌上的手冲咖啡", caption: "下午的咖啡", daysAgo: 0.9 },
  { key: "moment-dusk", name: "小记-傍晚.png", width: 1400, height: 800, format: "png", alt: "傍晚渐暗的天空", caption: "傍晚的天空", daysAgo: 1.4 },
  { key: "moment-shelf", name: "小记-书架.png", width: 1000, height: 1000, format: "png", alt: "书架的一层", caption: "整理书架", daysAgo: 2.1 },
  { key: "moment-road", name: "小记-路上.png", width: 1200, height: 800, format: "jpeg", alt: "下班路上的树影", caption: "路上的树影", daysAgo: 3.2 },
  { key: "moment-cat", name: "小记-猫.png", width: 1000, height: 1000, format: "png", alt: "窗台上打盹的猫", caption: "窗台上的猫", daysAgo: 4.2, paste: true },
  { key: "moment-autumn", name: "小记-秋.png", width: 1200, height: 800, format: "png", alt: "秋天的落叶和长椅", caption: "秋天来了", daysAgo: 5.3 },
  { key: "moment-night", name: "小记-夜.png", width: 1400, height: 800, format: "jpeg", alt: "夜里亮着的台灯", caption: "夜里的台灯", daysAgo: 6.5 },
  { key: "moment-breakfast", name: "小记-早餐.png", width: 900, height: 1200, format: "png", alt: "简单的早餐和一杯牛奶", caption: "早餐", daysAgo: 7.4 },
  { key: "moment-window", name: "小记-窗.png", width: 1200, height: 800, format: "png", alt: "清晨的窗台", caption: "清晨", daysAgo: 8.6 },
  { key: "unused-paper", name: "未使用-纸张.png", width: 1200, height: 800, format: "png", alt: "纸的纹理", caption: "", daysAgo: 12 },
  { key: "unused-blue", name: "未使用-蓝.png", width: 1200, height: 800, format: "png", alt: "蓝色的几何构成", caption: "", daysAgo: 13 },
  { key: "unused-grid", name: "未使用-网格.png", width: 1000, height: 1000, format: "png", alt: "网格构成", caption: "", daysAgo: 15 },
  { key: "unused-leaf", name: "未使用-叶子.png", width: 900, height: 1200, format: "png", alt: "叶子的影子", caption: "", daysAgo: 17 },
  { key: "unused-sand", name: "未使用-沙色.png", width: 1200, height: 800, format: "jpeg", alt: "沙色构成", caption: "", daysAgo: 19 },
  { key: "unused-ink", name: "未使用-墨色.png", width: 1200, height: 800, format: "png", alt: "墨色构成", caption: "", daysAgo: 21 },
  { key: "recycle-old-1", name: "旧图-废弃草图.png", width: 1200, height: 800, format: "png", alt: "", caption: "", daysAgo: 28, recycled: true },
  { key: "recycle-old-2", name: "旧图-过期素材.png", width: 900, height: 1200, format: "png", alt: "", caption: "", daysAgo: 30, recycled: true },
  { key: "recycle-old-3", name: "旧图-重复上传.jpg", width: 1000, height: 1000, format: "jpeg", alt: "", caption: "", daysAgo: 33, recycled: true }
];

const palettes = [
  ["#e8f1ff", "#a9c9ff", "#2f6fed", "#f7fbff"],
  ["#f6eee4", "#dfc6a4", "#9a6b45", "#fffaf3"],
  ["#e9f0ea", "#b9d2bf", "#4b7a61", "#f5faf6"],
  ["#f1e8fb", "#d4b8f5", "#6b46b8", "#faf7ff"],
  ["#fff2d8", "#f6ce79", "#b56b1f", "#fffcf5"],
  ["#ffe9e9", "#f5b3b3", "#b54a4a", "#fff8f8"],
  ["#e4f4fb", "#9fd4ea", "#2c7896", "#f5fbfe"],
  ["#eceaf7", "#bdb8df", "#514b85", "#f9f8fd"]
];

function rand(seed: number) {
  let state = (seed * 2654435761) >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

function artwork(spec: ImageSpec, index: number) {
  const random = rand(index + 11);
  const [c1, c2, c3, c4] = palettes[index % palettes.length];
  const w = spec.width, h = spec.height;
  const shapes: string[] = [];
  for (let i = 0; i < 4; i++) {
    const cx = w * (0.15 + random() * 0.7), cy = h * (0.15 + random() * 0.7);
    const r = Math.min(w, h) * (0.16 + random() * 0.24);
    shapes.push(`<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r.toFixed(1)}" fill="${i % 2 ? c2 : c3}" fill-opacity="${(0.18 + random() * 0.22).toFixed(2)}"/>`);
  }
  for (let i = 0; i < 3; i++) {
    const x = w * (0.08 + random() * 0.55), y = h * (0.1 + random() * 0.55);
    const rw = w * (0.22 + random() * 0.3), rh = h * (0.12 + random() * 0.28);
    const rot = ((random() - 0.5) * 24).toFixed(1);
    shapes.push(`<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${rw.toFixed(1)}" height="${rh.toFixed(1)}" rx="${Math.min(rw, rh) * 0.12}" fill="${i % 2 ? c4 : c3}" fill-opacity="${(0.35 + random() * 0.3).toFixed(2)}" transform="rotate(${rot} ${x.toFixed(1)} ${y.toFixed(1)})"/>`);
  }
  for (let i = 0; i < 5; i++) {
    const y = h * (0.12 + random() * 0.76);
    shapes.push(`<line x1="${(w * 0.06).toFixed(1)}" y1="${y.toFixed(1)}" x2="${(w * 0.94).toFixed(1)}" y2="${(y + (random() - 0.5) * h * 0.12).toFixed(1)}" stroke="${c3}" stroke-opacity="0.16" stroke-width="${Math.max(1, Math.min(w, h) * 0.003).toFixed(1)}"/>`);
  }
  const dots: string[] = [];
  const step = Math.min(w, h) / 12;
  for (let y = step; y < h; y += step) for (let x = step; x < w; x += step) dots.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${Math.max(1, Math.min(w, h) * 0.003).toFixed(1)}" fill="${c3}" fill-opacity="0.2"/>`);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c4}"/></linearGradient></defs>
    <rect width="${w}" height="${h}" fill="url(#bg)"/>
    <g>${dots.join("")}</g>
    <g>${shapes.join("")}</g>
    <rect x="${w * 0.035}" y="${h * 0.035}" width="${w * 0.93}" height="${h * 0.93}" fill="none" stroke="${c3}" stroke-opacity="0.18" stroke-width="${Math.max(1, Math.min(w, h) * 0.004).toFixed(1)}"/>
  </svg>`;
  return sharp(Buffer.from(svg)).toFormat(spec.format, spec.format === "jpeg" ? { quality: 88 } : {}).toBuffer();
}

type OwnedMedia = { id: string; version: number; name: string };
const mediaByKey = new Map<string, OwnedMedia>();
const use = (key: string, alt = "", caption = ""): MediaUse => {
  const item = mediaByKey.get(key);
  if (!item) throw new Error(`unknown media: ${key}`);
  return { mediaId: item.id, alt, caption, source: "" };
};
const inlineImage = (key: string, alt: string, caption = "") => imagesMarkdown([use(key, alt, caption)], "normal");
const gallery = (items: [key: string, alt: string, caption?: string][]) => {
  const uses = items.map(([key, alt, caption = ""]) => use(key, alt, caption));
  return imagesMarkdown(uses, "gallery", galleryColumns(uses.length));
};

async function seedMedia(database: DatabaseContext, actorId: string) {
  const media = mediaService(database, config.mediaQuotaBytes);
  for (const [index, spec] of imageSpecs.entries()) {
    const bytes = await artwork(spec, index);
    const uploaded = await media.upload({
      id: randomUUID(), name: spec.name, type: spec.format === "jpeg" ? "image/jpeg" : "image/png", bytes,
      source: spec.paste ? "paste" : "file"
    }, actorId);
    const updated = media.update(uploaded.id, uploaded.version, { alt: spec.alt, caption: spec.caption, source: "" }, actorId).item;
    mediaByKey.set(spec.key, { id: updated.id, version: updated.version, name: updated.originalName });
    database.sqlite.prepare("UPDATE media SET created_at = ? WHERE id = ?").run(daysAgo(spec.daysAgo).getTime(), updated.id);
    if (spec.recycled) media.recycle(updated.id, updated.version, actorId);
  }
}

function categoriesAndTags(database: DatabaseContext, actorId: string) {
  const categoryNames = [["随笔", "essays"], ["技术", "tech"], ["设计", "design"], ["工具", "tools"], ["阅读", "reading"], ["生活", "life"]] as const;
  const tagNames = [
    ["写作", "writing"], ["博客", "blog"], ["SQLite", "sqlite"], ["自托管", "self-hosting"], ["Markdown", "markdown"],
    ["排版", "typography"], ["设计", "design"], ["界面", "interface"], ["CSS", "css"], ["Next.js", "nextjs"],
    ["性能", "performance"], ["备份", "backup"], ["摄影", "photography"], ["阅读", "reading"], ["效率", "productivity"],
    ["旅行", "travel"], ["咖啡", "coffee"], ["长期主义", "long-term"], ["小记", "moments"], ["字体", "fonts"]
  ] as const;
  const categories = new Map<string, { id: string; name: string; slug: string }>();
  const tags = new Map<string, { id: string; name: string; slug: string }>();
  for (const [name, slug] of categoryNames) categories.set(name, createTaxonomy({ kind: "category", name, slug }, database, actorId));
  for (const [name, slug] of tagNames) tags.set(name, createTaxonomy({ kind: "tag", name, slug }, database, actorId));
  const taxonomy = taxonomyService(database);
  const orderedCategories = categoryNames.map(([name]) => categories.get(name)!.id);
  taxonomy.order({ ids: orderedCategories }, actorId);
  return { categories, tags };
}

type SeedArticle = {
  title: string; slug: string; category: string; tags: string[]; daysAgo: number; updatedDaysAgo?: number;
  pinned?: boolean; markdown: string; extraRevisions?: string[];
};

function publishedArticles(): SeedArticle[] {
  const flagship = [
    "写博客最怕的不是没东西写，而是三年后发现内容散落在四个平台、两种格式和一个过期的数据库里。",
    "",
    inlineImage("hero-sqlite", "桌面上的电脑、笔记本和一杯茶", "写作的地方不需要很复杂"),
    "",
    "所以这次的约束很简单：**所有内容都在一个 SQLite 文件和一个图片目录里**。备份就是复制这两样东西，迁移就是把它们搬到另一台机器。",
    "",
    "## 为什么不用托管 CMS",
    "",
    "托管服务替你做了很多事，也替你做了很多决定。一个人写字，用不上工作流、权限组和插件市场，反而要为它们的升级和价格变化负责。",
    "",
    "> 工具越少，注意力越容易回到句子上。",
    "",
    "## 一个文件能装下什么",
    "",
    "文章、版本、分类、标签、小记、评论、图片记录和设置都在同一个数据库里。SQLite 的 WAL 模式让读写互不打扰，备份可以在线完成。",
    "",
    table(),
    "",
    "## 写作与发布的距离",
    "",
    "草稿先落在数据库里，发布只是把当前草稿标记为公开版本。改到一半的段落不会漏到前台；撤回之后，旧版本仍然留在历史里。",
    "",
    "```ts",
    "// 一次完整备份：数据库在线快照 + 全部原图 + 有效配置",
    "await backups.create();",
    "```",
    "",
    "## 备份与恢复",
    "",
    "没有恢复演练的备份只是一份让人安心的文件。恢复会先写进隔离目录，再校验数据库完整性、图片字节和清单，最后才轮到切换。",
    "",
    "$$",
    "T(n) = \\sum_{i=1}^{n} 2^i",
    "$$",
    "",
    "## 图片也要有归宿",
    "",
    "每张图片有原图、几种派生尺寸和一张方形缩略图。原图保留字节校验，派生图可以重建；回收站里的图片要等引用它的文章和小记都不再使用它，才会真正离开。",
    "",
    gallery([
      ["gallery-light", "午后窗边落在地板上的光", "窗边的光"],
      ["gallery-rain", "雨后湿润的街道和倒影", "雨停之后"],
      ["gallery-coffee", "一杯咖啡放在摊开的笔记本旁", "今天的第二杯"]
    ]),
    "",
    "## 搜索与归档",
    "",
    "归档按年份分组，筛选条件写在网址里。搜索词、分类、标签、月份和排序都可以复制给别人，打开就是同一份结果[^search]。",
    "",
    "## 部署在厨房里",
    "",
    "镜像是多架构的，服务器上不用装依赖也不用编译。升级前先看发布说明里的“数据库迁移”一行，再按需执行一次显式迁移。",
    "",
    "## 剩下的，交给时间",
    "",
    "系统会继续变大，但约束可以保持很小：内容属于作者，数据能带走，页面打开就能读。剩下的，交给时间[^time]。",
    "",
    "[^search]: 筛选只改变地址和列表，不会重新记一次浏览。",
    "[^time]: 问渠那得清如许？为有源头活水来。"
  ].join("\n");

  const scrollbar = [
    "滚动条会占地方。它出现的那一下，如果页面没有替它留好位置，正文就会向左跳几像素；如果替它留了位置，位置又该留在哪一层？",
    "",
    inlineImage("scroll-diagram", "页头与内部滚动区域的抽象示意", "页头留在外面，滚动发生在里面"),
    "",
    "## 把滚动条关进内部容器",
    "",
    "页头、作者工具条和页面骨架填满视口，只有阅读区在下面滚动。滚动条因此只出现在阅读区右侧，不会推动页头，也不会在左右两边留下空槽。",
    "",
    "```css",
    ".reader-scroll {",
    "  flex: 1;",
    "  min-height: 0;",
    "  overflow-y: auto;",
    "  scrollbar-gutter: stable;",
    "}",
    "```",
    "",
    "## 短页面与长页面共用一条轴线",
    "",
    "阅读列按整个视口居中，不随滚动条槽收窄。同一组页面在长短之间切换时，标题和页头保持同一条左边界。",
    "",
    inlineImage("scroll-columns", "对齐的阅读列与页头边界示意", "短页面和长页面共用同一条轴线"),
    "",
    "## 目录与锚点跟着一起移动",
    "",
    "目录跟随新的滚动容器计算当前章节；点击标题后，标题停在阅读区顶部下方。回到顶部也只滚动阅读区，外层窗口始终停在 0。",
    "",
    "## 后台也是同一件事",
    "",
    "侧栏固定，主区域独立滚动并只留右侧滚动条槽。切换页面时主区域回到顶部，打开确认框也不会让设置表单左右移动。",
    "",
    "## 什么时候需要重新考虑",
    "",
    "如果将来出现多个可滚动分栏，或者页面需要整页打印，就该重新检查这套层级；但只读文章和个人后台，内部容器已经足够清楚。",
    "",
    "## 最后",
    "",
    "滚动条本身并不需要被藏起来，它只需要待在该待的地方。"
  ].join("\n");

  const cjk = [
    "中文和英文混排时，最容易被忽略的是引号和省略号。“ ” ‘ ’ … — 这几个字符中英文共用同一个码位，字体栈里谁排在前面，就按谁的样子画。",
    "",
    inlineImage("type-punctuation", "中文引号与省略号的排印细节", "全角标点也有自己的呼吸"),
    "",
    "## 标点也需要一套字体",
    "",
    "直接使用西文字体时，弯引号会变成半角，行首行尾的节奏立刻乱掉。把只覆盖这几个码位的字体放在栈首，是改动最小、效果最稳的办法。",
    "",
    "> 排版不是把字排整齐，而是让阅读不被打断。",
    "",
    "## 行高、字重与灰度",
    "",
    "正文 15px、行高 1.8 是一个适合长文的起点。标题用同一套无衬线，靠字重和间距区分层级，不需要再换一种字体。",
    "",
    "## 代码与正文的边界",
    "",
    "行内代码沿用等宽字体，但前后留一点空隙；代码块使用浅底和细分隔线，复制按钮安静地待在右上角。",
    "",
    "```css",
    "font-family: \"Limpid Punct Sans\", \"Noto Sans SC\", sans-serif;",
    "line-height: 1.8;",
    "```",
    "",
    "## 纸面的错觉",
    "",
    "这个站点不模拟纸张。没有阴影和纹理，只有对齐、留白和清晰的层级，让文字自己在屏幕上站住。"
  ].join("\n");

  const backup = [
    "备份要能恢复，才算备份。只把文件复制到另一个目录，并不能说明它在需要时一定装得回去。",
    "",
    inlineImage("backup-box", "整齐归档的备份盒与标签", "备份要能恢复，才算备份"),
    "",
    "## 一份完整备份里有什么",
    "",
    "数据库在线快照、全部图片原图、派生图清单、站点配置和一份可以逐项核对的清单。缺少任何一项，恢复都不应被报告为成功。",
    "",
    "1. 创建快照并校验数据库完整性。",
    "2. 复制图片和配置，逐个核对大小与哈希。",
    "3. 为整份备份写出清单，校验通过后才算完成。",
    "",
    "## 恢复先发生在隔离目录",
    "",
    "恢复不会直接改动正在运行的数据。它先把备份展开到独立目录，在副本上执行需要的迁移和完整性检查，再给出切换与回滚步骤。",
    "",
    "## 没有自动删除",
    "",
    "保留建议只在命令行列出，不会悄悄删掉旧备份。空间需要自己规划，但不会某天发现最需要的那份已经不在了。",
    "",
    "$$",
    "P_{\\text{ok}} = \\prod_{i=1}^{n} p_i",
    "$$"
  ].join("\n");

  const markdownYear = [
    "用 Markdown 写了一年，最大的变化不是打字更快，而是开始相信纯文本能活得比任何一个编辑器都久。",
    "",
    inlineImage("markdown-year", "叠放整齐的手稿与日期标签", "写下来，时间就有了刻度"),
    "",
    "## 格式是给未来的自己看的",
    "",
    "标题、列表、引用和脚注都很朴素，十年后的解析器也认得。复杂的排版交给渲染器，源文件保持干净。",
    "",
    "## 版本比保存按钮更可靠",
    "",
    "每次保存都是一个版本，发布只是指向其中一个。改坏了可以回到上一版，改到一半也不会影响读者看到的内容。",
    "",
    "## 写得慢一点",
    "",
    "Markdown 不帮你排版，也不催你发布。把一段话写清楚，比同时打开五个工具更接近写作本身。",
    "",
    "> 写作是一种整理：把散落的念头放回顺序里。"
  ].join("\n");

  const onMoments = [
    "长文章需要结构，短想法只需要一个地方落下。小记就是那个地方：没有标题，没有摘要，也不用先想好分类。",
    "",
    inlineImage("moments-note", "贴在墙上的几张便签", "短一点的想法"),
    "",
    "## 一条小记可以是什么",
    "",
    "一句话、一段路上看到的风景、一张照片，或者几件同时发生的小事。时间就是它的顺序，不需要额外编号。",
    "",
    "## 公开与留给自己",
    "",
    "有些想法适合马上分享，有些只想留给自己。每一条都可以单独选择可见性，文字和图片随时还能改。",
    "",
    "## 从一条小记长成文章",
    "",
    "偶尔，一条小记会越长越大。把它展开成文章草稿，原来的小记仍然留在时间线上，新的文章可以慢慢写。"
  ].join("\n");

  const deploy = [
    "服务器上最舒服的部署，是只做一道选择题：拉取哪个版本。构建、依赖和运行时都留在镜像里，服务器不需要为它们准备环境。",
    "",
    inlineImage("deploy-terminal", "显示构建日志的终端窗口", "一条命令，把新版本送上去"),
    "",
    "## 多架构镜像",
    "",
    "同一个版本同时提供 amd64 与 arm64，小内存机器也能直接运行。固定版本标签适合升级和回滚，次版本与 latest 留给需要跟随的时候。",
    "",
    "```bash",
    "docker compose --env-file deploy/compose.env -f deploy/compose.yaml pull",
    "docker compose --env-file deploy/compose.env -f deploy/compose.yaml up -d",
    "```",
    "",
    "## 反向代理只负责三件事",
    "",
    "TLS、跳转和可信的客户端 IP。应用只在代理密钥对上时采用转发头，访客伪造也没有用。",
    "",
    "## 升级前先看发布说明",
    "",
    "版本是否需要迁移数据库，发布说明第一行就会写清楚。需要时先备份、停应用，再显式执行迁移，失败也能回到旧镜像和旧数据。",
    "",
    "## 日志与健康检查",
    "",
    "容器启动第一行是版本号和提交，`/api/health` 也返回同样的信息。确认跑的是哪个版本，不应该靠猜。"
  ].join("\n");

  const imagesPost = [
    "写文章时，图片往往比文字更难搬家。原图、缩略图、不同宽度的派生尺寸，还有被引用在历史版本里的旧图片，都需要有清楚的规则。",
    "",
    inlineImage("images-shelf", "摆着相册的书架", "图片也要有退路"),
    "",
    "## 图片只属于媒体库",
    "",
    "正文只保存媒体 ID，不保存磁盘路径。这样换目录、重建派生图或调整尺寸时，正文不需要跟着改。",
    "",
    "::image{src=\"/media/__GALLERY_SHELF__\" align=\"right\" width=\"46%\" alt=\"书架上的相册\" caption=\"相册也需要目录\" source=\"\"}",
    "",
    "## 回收站不会立刻删除文件",
    "",
    "只要还有文章版本、小记或关于页引用一张图，它就不能被回收。即使文章在回收站里，图片也先留着，等文章彻底删除之后才释放。",
    "",
    "## 宽度与对齐写在图片行里",
    "",
    "普通图片跟随阅读列；需要靠左、靠右或缩窄时，图片指令把对齐和宽度写在那一行里，预览和公开页得到同样的结果。"
  ].join("\n");

  const rainyShelf = [
    "雨下了一整天，适合把书架最下面一层重新整理一遍。旧书里夹着车票和便签，有些字已经褪色。",
    "",
    inlineImage("shelf-rain", "雨天靠窗的书架", "适合翻旧书的天气"),
    "",
    "## 重读旧书",
    "",
    "第一次读时划下的句子，现在看有些已经不同意了。这大概就是重读的用处：知道自己的想法也曾经变过。",
    "",
    "## 把书放回去",
    "",
    "整理到最后，书架并没有更整齐，只是知道自己有哪些书了。下次想找哪一本，不用再从头翻起。"
  ].join("\n");

  const shortBank = [
    ["把写作当成整理", "writing-is-organizing", "随笔", ["写作", "长期主义"], 48, "写完一段再回头看，常常会发现真正想说的只有其中一句。写作不是把想法倒出来，而是把它们放回顺序里。", "把一天里最值得记住的三件事写下来，比列一份宏大的计划更容易坚持。"],
    ["把注意力留给文字", "attention-to-text", "随笔", ["写作", "效率"], 64, "写作时关掉多余的窗口，让页面上只剩下正在写的那一段。设备越安静，句子越容易连起来。", "## 一个小练习\n\n每次开始写之前，先把今天想解决的一个问题写在最上面。写偏了，就回到那一行。"],
    ["周末的咖啡笔记", "weekend-coffee-notes", "生活", ["咖啡", "摄影"], 76, "周末早上不设闹钟，磨豆子的声音比任何提示音都让人安心。等水烧开的时间，刚好够把窗外看一遍。", "## 豆子与水温\n\n浅烘的豆子用稍低一点的水温，味道会更清晰；深烘则可以大胆一点，让苦味和甜味一起出来。"],
    ["从旧站搬家", "moving-the-old-site", "技术", ["博客", "自托管", "备份"], 91, "旧站的文章导出来之后，先别急着删。把链接、图片和日期逐项核对一遍，再开始新的写作。", "## 先固定地址\n\n文章的网址一旦公开，就尽量不要变。确实要变时，让旧地址跳到新地址，别人收藏的链接才不会失效。"],
    ["把 CSS 写短一点", "shorter-css", "技术", ["CSS", "界面", "性能"], 108, "样式表变长往往不是因为需求多，而是因为同一件事被写了很多遍。先找重复，再找例外。", "## 变量先于组件\n\n颜色、字号和间距先收进变量里，组件只决定怎么组合它们。以后调整主题，只改一处就够了。"],
    ["阅读器的三种速度", "three-speeds-of-reading", "阅读", ["阅读", "写作"], 132, "有些文章适合逐句读，有些适合快速扫过标题，还有些只值得看一眼结论。允许自己用不同的速度阅读。", "收藏夹里的文章不会自动变少，真正被读过的才算数。"],
    ["设计里的留白", "whitespace-in-design", "设计", ["设计", "排版"], 156, "留白不是空着没放东西，而是让重要的内容有地方呼吸。元素越多，越需要删掉一些才能看清重点。", "## 先定内容宽度\n\n阅读列窄一点，眼睛回头找下一行的距离就短一点。所有的标题和图片都围绕这条列来排。"],
    ["不做一个全能系统", "not-a-do-everything-system", "技术", ["博客", "写作"], 183, "功能越多，维护成本越高。一个个人博客只需要把写作、发布、备份和阅读做好，剩下的都可以晚点再说。", "## 约束是保护\n\n明确的不做清单，比不断增长的功能清单更能让一个项目活得久。"],
    ["七月，去海边", "july-by-the-sea", "生活", ["旅行", "摄影"], 198, "傍晚的海风把白天的热气吹散，远处的云被夕阳染成橘色。手机拍不下来的部分，就用文字记一点。", "## 带一本薄书\n\n旅行时带一本随时可以放下的书，排队和等车的时间就不会那么长。"],
    ["备份清单", "backup-checklist", "工具", ["备份", "SQLite"], 220, "把备份当成一次小型的发布：创建、校验、记录位置，再尝试从里面恢复一次。每一步都能写成一个勾选项。", "## 只保留需要的份数\n\n备份不是越多越好，过期的副本更容易让人误以为还有退路。定期演练恢复，知道哪一份真的能用。"],
    ["小记的节奏", "rhythm-of-moments", "随笔", ["写作", "效率"], 245, "不是每个想法都值得写成长文。有时候一段两三行的小记，反而更接近当下真实的心情。", "## 先记下来\n\n等有空再整理，往往就不会再有那个心情。先把关键词放在小记里，之后再决定要不要展开。"],
    ["网页字体加载记", "web-font-loading", "技术", ["排版", "CSS", "性能"], 268, "网页字体不应该挡住阅读。先用系统字体把内容显示出来，再让下载好的字体悄悄替换上去。", "## 子集与回退\n\n只保留常用的字符集，并在字体栈里放好回退字体。网络慢的时候，页面依然能好好读。"],
    ["给未来的自己留言", "note-to-future-self", "随笔", ["写作", "长期主义"], 295, "有些问题当时想不明白，先写下来。过一阵再读，答案可能已经出现在字里行间。", "写下的日期和心情都是坐标，过几年再看，会知道自己走了多远。"],
    ["一个人维护的博客", "a-blog-for-one", "随笔", ["博客", "自托管"], 328, "没有团队，也没有排期。能坚持写下去，靠的是把发布流程缩到最短，让想写的时候随时可以开始。", "## 少即是多\n\n不用追每一个新功能，把现有的页面和工具用得顺手，就已经很好了。"],
    ["午后的窗边", "afternoon-window", "生活", ["摄影", "咖啡"], 361, "光线慢慢从桌面移到墙角，一杯咖啡从热放到凉。什么都不做的一个下午，也很完整。", inlineImage("window-afternoon", "午后阳光落在窗台上", "下午四点")],
    ["表格里的中文排版", "tables-in-chinese", "设计", ["排版", "设计"], 392, "中文表格里的数字和文字混排，最容易乱的是空列和对齐。让数字右对齐、文字左对齐，行高留足，表格就安静了。", "## 表格也要有边界\n\n用细线分隔表头和内容，不要给每一格都加重底色。信息清楚之后，装饰越少越好。"],
    ["静态站点与 SQLite", "static-site-and-sqlite", "技术", ["SQLite", "博客"], 426, "静态站点的好处是快，难点是更新。把内容放在 SQLite 里，渲染结果按需生成，部署和写作都能保持简单。", "## 数据在本地\n\n数据库就是磁盘上的一个文件，备份和迁移都不需要额外的服务。对一个个人站点来说，这已经足够可靠。"],
    ["读《写作这回事》", "on-writing-book", "阅读", ["阅读", "写作"], 452, "书里没有复杂的公式，只有一些很朴素的提醒：多读、多写，把初稿写出来，再去修改它。", "## 先写完\n\n第一遍只负责把东西写出来，不要一边写一边删。等到全文都在了，再决定哪些句子应该留下来。"],
    ["把清单做完", "finish-the-list", "随笔", ["效率", "长期主义"], 489, "清单越写越长，真正轻松的时刻是把最后一件事划掉。少列几件，认真做完，比同时盯着十件更让人安心。", "把明天的三件事写在纸上，今晚就可以放心合上电脑。"],
    ["深色模式的蓝", "blue-in-dark-mode", "设计", ["界面", "CSS"], 521, "深色背景上的蓝色如果太暗会沉下去，太亮又刺眼。让蓝色跟着主题稍微提亮，链接和焦点才都能看清。", "## 对比度不是越高越好\n\n正文保持柔和的浅色，链接用更鲜明的蓝。层级靠明度差和位置，而不是靠一味加亮。"],
    ["图片说明怎么写", "image-captions", "设计", ["写作", "摄影", "设计"], 560, "图片的描述写给读屏软件，图注写给读者。两者经常被混为一谈，却承担着不同的任务。", "## 描述要具体\n\n「窗边的光」比「一张图片」有用得多；图注则可以补充照片之外的时间、地点和心情。"],
    ["海边的早晨", "morning-by-the-sea", "生活", ["旅行", "摄影"], 640, inlineImage("sea-july", "夏天傍晚的海面和远处的云", "七月，去海边") + "\n\n清晨的海面很平，船还没有出发。沿着岸边走一会儿，再回到住处写了几行字。", "## 早起一点\n\n旅行时早起一次，能看到一个地方还没被游客叫醒的样子。"],
    ["雨停之后", "after-the-rain", "生活", ["摄影"], 705, gallery([["gallery-rain", "雨后湿润的街道和倒影", "雨停之后"], ["gallery-light", "午后窗边落在地板上的光", "窗边的光"]]) + "\n\n雨停的时候，街上的灯刚亮起来。路面像一面不太平整的镜子，把行人和招牌都映得长长的。", "## 带相机出门\n\n雨后的颜色比晴天更浓，树叶和墙面都像刚洗过一样。"],
    ["一年的小记", "a-year-of-notes", "随笔", ["写作", "博客"], 820, "翻回去读一整年的小记，会看到很多已经忘记的小事：某天的雨、某本书里的一句话、一次临时起意的散步。", "## 时间线\n\n它们没有标题，也不需要被整理成文章。按时间排在一起，就是这一年最真实的样子。"],
    ["周末整理书桌", "weekend-desk", "生活", ["咖啡", "效率"], 610, "把桌上的东西一件件拿起来，擦干净再放回去。最后留下的不过是一盏灯、一个本子和一支常用的笔。", inlineImage("desk-notes", "书桌一侧的纸笔和台灯", "写作从一张干净的桌面开始")],
    ["写完再删", "write-then-delete", "随笔", ["写作"], 480, "第一稿写得乱一点没关系。先把想法全部放出来，再回头删掉重复和犹豫的句子。", "## 修改的乐趣\n\n好文章常常不是写出来的，而是改出来的。删掉一句不必要的话，剩下的那句反而更有力量。"],
    ["关于早起的记录", "early-rising-notes", "生活", ["效率", "长期主义"], 750, "早起不是为了多做多少事，而是给一天留一段没人打扰的时间。读几页书，写几行字，再开始准备出门。", "天还没完全亮的时候，世界好像只属于早起的人。"],
    ["给图片写说明", "writing-image-alt", "设计", ["设计", "写作"], 680, "一张图片的替代文字应该告诉别人画面里有什么，而不是重复标题。短短一句话，也能让内容对更多人友好。", "## 先描述再解释\n\n先说画面里看得到的东西，再决定要不要补充背景。看图和读字一样，都需要清楚的线索。"]
  ] as const;

  const all: SeedArticle[] = [
    { title: "把博客放回一个 SQLite 文件里", slug: "one-sqlite-file", category: "技术", tags: ["博客", "SQLite", "自托管", "写作"], daysAgo: 2, updatedDaysAgo: 0.4, pinned: true, markdown: flagship },
    { title: "把滚动条关进内容区里", slug: "scrollbar-inside-content", category: "设计", tags: ["界面", "CSS", "设计"], daysAgo: 1, pinned: true, markdown: scrollbar },
    { title: "中文排版里的标点挤压", slug: "cjk-punctuation", category: "设计", tags: ["排版", "设计", "字体"], daysAgo: 6, pinned: true, markdown: cjk },
    { title: "备份要能恢复，才算备份", slug: "restore-or-it-did-not-happen", category: "工具", tags: ["备份", "自托管"], daysAgo: 10, markdown: backup },
    { title: "用 Markdown 写作一年", slug: "a-year-of-markdown", category: "随笔", tags: ["写作", "Markdown", "长期主义"], daysAgo: 14, markdown: markdownYear },
    { title: "关于小记", slug: "on-moments", category: "随笔", tags: ["写作", "博客"], daysAgo: 18, markdown: onMoments },
    { title: "部署只要一条命令", slug: "deploy-in-one-command", category: "技术", tags: ["自托管", "Next.js"], daysAgo: 25, markdown: deploy },
    { title: "图片的体面退路", slug: "images-have-a-way-back", category: "工具", tags: ["备份", "设计"], daysAgo: 33, markdown: imagesPost.replace("__GALLERY_SHELF__", mediaByKey.get("images-shelf")!.id) },
    { title: "雨天的书架", slug: "bookshelf-on-a-rainy-day", category: "生活", tags: ["阅读", "摄影"], daysAgo: 41, markdown: rainyShelf }
  ];
  for (const [title, slug, category, tags, days, first, second] of shortBank) {
    const secondText = second.startsWith("## ") || second.startsWith("![") || second.startsWith(":::") ? second : `## 后来\n\n${second}`;
    all.push({
      title, slug, category, tags: [...tags], daysAgo: days,
      markdown: [first, "", secondText].join("\n")
    });
  }
  // A few articles have histories longer than one revision and some get edited after publishing.
  const flagshipExtra = [
    `${flagship}\n\n<!-- 初稿：待补充部署和备份细节 -->`,
    `${flagship}\n\n<!-- 第二稿：补上目录与脚注 -->`
  ];
  all[0].extraRevisions = [flagshipExtra[0], flagshipExtra[1]];
  all[2].extraRevisions = [`${cjk}\n\n<!-- 排版笔记初稿 -->`];
  return all;
}

function table() {
  return [
    "| 内容 | 存放位置 | 备份方式 |",
    "| --- | --- | --- |",
    "| 文章与版本 | SQLite | 在线快照 |",
    "| 小记与评论 | SQLite | 在线快照 |",
    "| 图片 | uploads 目录 | 原图逐张复制并校验 |",
    "| 设置 | SQLite | 随数据库一起保存 |"
  ].join("\n");
}

async function seedArticles(database: DatabaseContext, actorId: string, categories: Map<string, { id: string }>, tags: Map<string, { id: string }>) {
  const articles = articleService(database);
  const publishedIds = new Map<string, string>();
  for (const [index, def] of publishedArticles().entries()) {
    const created = articles.createArticle(actorId);
    const categoryId = categories.get(def.category)?.id ?? null;
    const tagIds = def.tags.map(tag => tags.get(tag)!.id);
    const baseDraft = { ...draftValues(created.draft), title: def.title, slug: def.slug, markdown: def.markdown, categoryId, tagIds, pinned: !!def.pinned, publishedAt: daysAgo(def.daysAgo).toISOString() };
    let saved = articles.saveDraft(created.id, baseDraft, created.version, actorId);
    if (def.extraRevisions) {
      let version = saved.version;
      for (const markdown of def.extraRevisions) {
        saved = articles.saveDraft(created.id, { ...baseDraft, markdown }, version, actorId);
        version = saved.version;
      }
      saved = articles.saveDraft(created.id, baseDraft, version, actorId);
    }
    const published = articles.publish(created.id, saved.draft.id, saved.version, actorId);
    publishedIds.set(def.slug, published.id);
    // Keep the list and "updated" ordering aligned with the simulated dates.
    const updatedAt = daysAgo(def.updatedDaysAgo ?? def.daysAgo).getTime();
    database.sqlite.prepare("UPDATE articles SET public_updated_at = ? WHERE id = ?").run(updatedAt, published.id);
    database.sqlite.prepare("UPDATE article_revisions SET created_at = ? WHERE id = ?").run(updatedAt, published.draft.id);
    // One article gets a redirect after its published slug is changed.
    if (index === 4) {
      const moved = articles.saveDraft(published.id, { ...baseDraft, slug: "markdown-year", markdown: baseDraft.markdown }, published.version, actorId);
      const movedPublished = articles.publish(published.id, moved.draft.id, moved.version, actorId);
      publishedIds.delete(def.slug);
      publishedIds.set("markdown-year", movedPublished.id);
    }
    // Two published articles carry unpublished edits ("changed" in the admin).
    if (index === 1) {
      articles.saveDraft(published.id, { ...baseDraft, markdown: `${def.markdown}\n\n## 还在修改的段落\n\n这一段只存在于草稿里，前台仍然显示已经发布的版本。` }, published.version, actorId);
    }
    if (index === 6) {
      articles.saveDraft(published.id, { ...baseDraft, title: `${def.title}（修订中）`, markdown: `${def.markdown}\n\n正在补充新的部署说明。` }, published.version, actorId);
    }
  }

  // A withdrawn article: published once, then pulled back to a draft-like public state.
  const withdrawnCreated = articles.createArticle(actorId);
  const withdrawnSaved = articles.saveDraft(withdrawnCreated.id, {
    ...draftValues(withdrawnCreated.draft), title: "一篇撤回的文章", slug: "withdrawn-article",
    markdown: "这篇文章曾经发布过，后来被撤回。后台仍然保留它的版本历史。", categoryId: categories.get("随笔")!.id,
    tagIds: [tags.get("写作")!.id], publishedAt: daysAgo(12).toISOString()
  }, withdrawnCreated.version, actorId);
  const withdrawnPublished = articles.publish(withdrawnCreated.id, withdrawnSaved.draft.id, withdrawnSaved.version, actorId);
  articles.unpublish(withdrawnCreated.id, withdrawnPublished.version, actorId);

  // Drafts of varying lengths.
  const drafts = [
    ["关于“慢”的几种写法", "随笔", ["写作", "长期主义"], "慢不是把速度降下来，而是把注意力放回正在做的事情上。\n\n## 提纲\n\n- 慢与拖延的区别\n- 一次只做一件事\n- 给自己留一点空白"],
    ["未完成的工具清单", "工具", ["效率", "备份"], "还想去试一试的几件小工具：\n\n1. 一个更安静的编辑器\n2. 能自动校验的备份脚本\n3. 一条只读的 Agent 查询接口"],
    ["2027 年写作计划", "随笔", ["写作"], "先把想写的题目列下来，数量不重要，重要的是每周都留下一点字。"]
  ] as const;
  for (const [title, category, postTags, markdown] of drafts) {
    const created = articles.createArticle(actorId);
    articles.saveDraft(created.id, {
      ...draftValues(created.draft), title, markdown, categoryId: categories.get(category)!.id,
      tagIds: postTags.map(tag => tags.get(tag)!.id), publishedAt: null
    }, created.version, actorId);
  }

  // Recycle bin: one plain draft and one previously withdrawn article.
  const recycledDraft = articles.createArticle(actorId);
  const recycledSaved = articles.saveDraft(recycledDraft.id, {
    ...draftValues(recycledDraft.draft), title: "回收站里的草稿", markdown: "这篇草稿被移到了回收站。",
    categoryId: categories.get("技术")!.id, tagIds: [tags.get("博客")!.id]
  }, recycledDraft.version, actorId);
  articles.recycle(recycledSaved.id, recycledSaved.version, actorId);

  const recycledOncePublished = articles.createArticle(actorId);
  const oldSaved = articles.saveDraft(recycledOncePublished.id, {
    ...draftValues(recycledOncePublished.draft), title: "旧文：一次失败的尝试", slug: "old-failed-attempt",
    markdown: "这篇文章先发布、再撤回，最后移到了回收站。", categoryId: categories.get("随笔")!.id,
    tagIds: [tags.get("写作")!.id], publishedAt: daysAgo(55).toISOString()
  }, recycledOncePublished.version, actorId);
  const oldPublished = articles.publish(recycledOncePublished.id, oldSaved.draft.id, oldSaved.version, actorId);
  const oldWithdrawn = articles.unpublish(recycledOncePublished.id, oldPublished.version, actorId);
  articles.recycle(oldWithdrawn.id, oldWithdrawn.version, actorId);

  return { publishedIds, flagshipId: publishedIds.get("one-sqlite-file")!, scrollId: publishedIds.get("scrollbar-inside-content")!, cjkId: publishedIds.get("cjk-punctuation")! };
}

function momentSeeds() {
  return [
    { text: "傍晚换了新的编辑器字体，突然觉得之前写的东西都好读了一点。", keys: [], visibility: "public" as const, daysAgo: 0.1 },
    { text: "雨停了，窗外的树叶很亮，像刚洗过。", keys: ["moment-rain"], visibility: "public" as const, daysAgo: 0.3 },
    { text: "今天把归档页的筛选改成了 URL 参数，复制链接给朋友，打开就是同一个结果。", keys: [], visibility: "public" as const, daysAgo: 0.7 },
    { text: "下午的咖啡冲得有点淡，不过正好适合读一会儿书。", keys: ["moment-coffee"], visibility: "public" as const, daysAgo: 1.2 },
    { text: "傍晚的天空是橘色的，拍下来之后还是觉得眼睛看到的更好看。", keys: ["moment-dusk"], visibility: "public" as const, daysAgo: 1.8 },
    { text: "把书架最下面一层重新整理了一遍，找到了几张忘了夹在书里的车票。", keys: ["moment-shelf", "gallery-light"], visibility: "public" as const, daysAgo: 2.4 },
    { text: "下班路上的树影被路灯拉得很长。", keys: ["moment-road", "moment-night", "moment-cat"], visibility: "public" as const, daysAgo: 3.1 },
    { text: "备份恢复演练做完了：从一份三周前的备份里，完整找回了一篇误删的草稿。", keys: [], visibility: "public" as const, daysAgo: 3.8 },
    { text: "窗台上的猫睡了一下午，偶尔抬头看看外面的鸟。", keys: ["moment-cat"], visibility: "public" as const, daysAgo: 4.5 },
    { text: "秋天来了，路边的长椅上落了一层叶子。", keys: ["moment-autumn"], visibility: "public" as const, daysAgo: 5.2 },
    { text: "夜里的台灯只照亮桌面这一小块，刚好够写几行字。", keys: ["moment-night"], visibility: "public" as const, daysAgo: 6.1 },
    { text: "今天早餐认真煎了一个蛋，没有一边看手机一边吃。", keys: ["moment-breakfast", "gallery-coffee"], visibility: "public" as const, daysAgo: 7.2 },
    { text: "清晨的窗台上有一点雾，远处的楼慢慢清楚起来。", keys: ["moment-window"], visibility: "public" as const, daysAgo: 8.1 },
    { text: "读完一本关于字体的书——“字体是文字的衣服”。", keys: [], visibility: "public" as const, daysAgo: 9.3 },
    { text: "中午出去走了十分钟，发现楼下的花已经换了一轮。", keys: ["moment-autumn", "moment-window", "moment-rain", "moment-road"], visibility: "public" as const, daysAgo: 10.4 },
    { text: "给一篇旧文章改了网址，旧的链接会自动跳过去，心里踏实了一点。", keys: [], visibility: "public" as const, daysAgo: 11.6 },
    { text: "整理相册时发现，同一扇窗在不同天气里像两个地方。", keys: ["gallery-light", "moment-rain"], visibility: "public" as const, daysAgo: 12.5 },
    { text: "今天的待办只写了一件事：把这段说明文字写清楚。", keys: [], visibility: "public" as const, daysAgo: 13.7 },
    { text: "楼下的咖啡店换了新豆子，酸味明亮，适合下午。", keys: ["moment-coffee", "moment-breakfast", "moment-dusk"], visibility: "public" as const, daysAgo: 15.2 },
    { text: "夜里下了一阵雨，早上出门时地面还是湿的。", keys: ["moment-rain"], visibility: "public" as const, daysAgo: 16.8 },
    { text: "把旧照片重新导出成 WebP，文件小了一半，颜色看起来没有差多少。", keys: ["moment-shelf"], visibility: "public" as const, daysAgo: 18.3 },
    { text: "周末去了一趟海边，风很大，帽子差点被吹走。", keys: ["sea-july", "moment-dusk"], visibility: "public" as const, daysAgo: 20.1 },
    { text: "有些想法只适合留在小记里，不必每一段都长成文章。", keys: [], visibility: "public" as const, daysAgo: 22.4 },
    { text: "一年快结束了，翻了翻今年的小记，比想象中写得多。", keys: [], visibility: "public" as const, daysAgo: 24.6 },
    { text: "一条还没发布的小记，只给自己看。", keys: [], visibility: "private" as const, daysAgo: 0.5 },
    { text: "夜里想到一个题目，先记在这里，明天再看还想不想写。", keys: [], visibility: "private" as const, daysAgo: 4.2 },
    { text: "给文章配图挑了半天，最后选了一张最简单的。", keys: ["unused-paper"], visibility: "private" as const, daysAgo: 9.8 },
    { text: "这条小记已经移到回收站。", keys: ["unused-blue"], visibility: "public" as const, daysAgo: 14.1, trashed: true },
    { text: "另一条在回收站里的小记，图片仍然保留。", keys: ["unused-grid"], visibility: "private" as const, daysAgo: 17.3, trashed: true }
  ];
}

async function seedMoments(database: DatabaseContext, actorId: string) {
  const moments = momentService(database);
  const publicIds: string[] = [];
  for (const seed of momentSeeds()) {
    const images = seed.keys.map((key, index) => ({ ...use(key, "", index === 0 ? "一条小记的配图" : ""), mediaId: mediaByKey.get(key)!.id }));
    const created = moments.create({ id: randomUUID(), text: seed.text, images, visibility: seed.visibility }, actorId);
    let current = moments.update(created.id, { expectedVersion: created.version, postedAt: daysAgo(seed.daysAgo).toISOString() }, actorId);
    if (seed.trashed) current = moments.remove(current.id, current.version, actorId);
    else if (seed.visibility === "public") publicIds.push(current.id);
    database.sqlite.prepare("UPDATE moments SET created_at = ?, updated_at = ? WHERE id = ?").run(daysAgo(seed.daysAgo).getTime(), daysAgo(seed.daysAgo).getTime(), current.id);
  }
  return publicIds;
}

function commentAuthor(name: string) {
  return `seed-${name}-${randomBytes(4).toString("hex")}`;
}

async function seedComments(database: DatabaseContext, actorId: string) {
  const comments = commentService(database);
  const flagship = "one-sqlite-file";
  const seeds = [
    { slug: flagship, name: "小满", site: "https://example.com/xiaoman", markdown: "很喜欢“所有内容都在一个文件和目录里”这个约束。备份思路很清楚。", daysAgo: 1.2 },
    { slug: flagship, name: "林间", markdown: "想问一下，图片的派生尺寸在恢复时也会一起重建吗？", daysAgo: 1.1 },
    { slug: flagship, name: "阿澈", markdown: "同问，尤其关心回收站里的图片什么时候会真正释放空间。", daysAgo: 1.0 },
    { slug: flagship, name: "南风", site: "https://example.org/nanfeng", markdown: "排版很舒服，目录在左边的留白里刚刚好。", daysAgo: 0.9 },
    { slug: flagship, name: "白露", markdown: "“没有恢复演练的备份只是一份让人安心的文件”，这句很戳。", daysAgo: 0.8 },
    { slug: flagship, name: "青山", markdown: "希望以后能看到更多关于部署和升级的细节。", daysAgo: 0.7 },
    { slug: flagship, name: "木木", markdown: "小记和文章共用一套媒体库这个设计很省心。", daysAgo: 0.6 },
    { slug: flagship, name: "冬青", markdown: "已经在本地照着搭了一套，迁移比想象中顺利。", daysAgo: 0.5 },
    { slug: flagship, name: "七月", markdown: "页面打开很快，读长文的时候眼睛不累。", daysAgo: 0.4 },
    { slug: flagship, name: "半山", markdown: "表格样式也很克制，和正文的层级很统一。", daysAgo: 0.35 },
    { slug: flagship, name: "阿远", markdown: "喜欢这种把规则写清楚的博客。", daysAgo: 0.3 },
    { slug: flagship, name: "小鹿", markdown: "图组的宽高比在手机上也很稳定。", daysAgo: 0.25 },
    { slug: flagship, name: "橙子", markdown: "看完去把自己的收藏夹整理了一遍。", daysAgo: 0.2 },
    { slug: flagship, name: "晚风", markdown: "期待下一篇讲讲搜索和归档。", daysAgo: 0.15 },
    { slug: flagship, name: "一苇", markdown: "图片能单独设置对齐和宽度，写图片笔记很方便。", daysAgo: 0.1 },
    { slug: flagship, name: "栗子", markdown: "备份校验那段写得很实在。", daysAgo: 0.05 },
    { slug: "scrollbar-inside-content", name: "简", markdown: "内部滚动条这个思路好，页头终于不会跟着滚走了。", daysAgo: 0.8 },
    { slug: "scrollbar-inside-content", name: "纸舟", markdown: "长短页面切换的时候标题位置完全不动，很稳。", daysAgo: 0.6 },
    { slug: "scrollbar-inside-content", name: "青禾", markdown: "手机上的底部栏和目录也都正常，赞。", daysAgo: 0.4 },
    { slug: "cjk-punctuation", name: "木棉", markdown: "标点字体子集真是细节里的功夫。", daysAgo: 2.2 },
    { slug: "cjk-punctuation", name: "远山", markdown: "中文排版确实值得单独写一篇。", daysAgo: 2.0 },
    { slug: "restore-or-it-did-not-happen", name: "石桥", markdown: "隔离目录恢复这一步很安心。", daysAgo: 4.2 },
    { slug: "markdown-year", name: "鹿鸣", markdown: "写下来，时间就有了刻度。", daysAgo: 5.1 },
    { slug: "deploy-in-one-command", name: "海盐", markdown: "多架构镜像对小主机太友好了。", daysAgo: 8.4 },
    { slug: "markdown-year", name: "匿名读者", markdown: "这条评论稍后会被管理员隐藏，用来查看后台筛选。", daysAgo: 6.4 },
    { slug: "one-sqlite-file", name: "只给自己看", markdown: "这是一条仅管理员可见的私密评论。", daysAgo: 0.02, private: true },
    { slug: "one-sqlite-file", name: "小满", markdown: "补充一句：恢复后记得核对图片哈希。", daysAgo: 0.9, replyTo: 0 },
    { slug: "one-sqlite-file", name: "阿澈", markdown: "谢谢，明白了。", daysAgo: 0.85, replyTo: 2 },
    { slug: "scrollbar-inside-content", name: "简", markdown: "补充：打开确认框时后台内容也不会左右移动。", daysAgo: 0.55, replyTo: 16 }
  ] as const;
  const created: { id: string; daysAgo: number; slug: string; markdown: string }[] = [];
  const idsBySlug: string[] = [];
  for (const seed of seeds) {
    const parent = "replyTo" in seed ? idsBySlug.find((_, index) => index === seed.replyTo) : undefined;
    const response = comments.create(seed.slug, {
      name: seed.name, website: "site" in seed ? seed.site ?? "" : "", markdown: seed.markdown,
      parentId: parent ?? null, visibility: "private" in seed && seed.private ? "private" : "public"
    }, commentAuthor(seed.name));
    if (!("replyTo" in seed)) idsBySlug.push(response.id);
    created.push({ id: response.id, daysAgo: seed.daysAgo, slug: seed.slug, markdown: seed.markdown });
    if (seed.slug === "markdown-year" && seed.markdown.includes("隐藏")) comments.moderate({ id: response.id, action: "hide" }, actorId);
    if (seed.slug === "scrollbar-inside-content" && seed.markdown.includes("内部滚动条")) comments.moderate({ id: response.id, action: "pin" }, actorId);
  }
  for (const item of created) {
    database.sqlite.prepare("UPDATE comments SET created_at = ? WHERE id = ?").run(daysAgo(item.daysAgo).getTime(), item.id);
  }
}

function seedViews(database: DatabaseContext, articleIds: Map<string, string>, momentIds: string[]) {
  const sqlite = database.sqlite;
  sqlite.prepare("DELETE FROM page_view_periods").run();
  const start = localDay(daysAgo(29));
  sqlite.prepare("INSERT INTO page_view_periods (start_day, end_day) VALUES (?, NULL)").run(start);
  const insert = sqlite.prepare(`INSERT INTO page_views_daily (day, page_type, page_id, visitor, views)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(day, page_type, page_id, visitor) DO UPDATE SET views = excluded.views`);
  const articleEntries = [...articleIds.entries()];
  const popular = articleEntries.slice(0, 7);
  for (let offset = 29; offset >= 0; offset--) {
    const date = new Date(now - offset * 86_400_000);
    const day = localDay(date);
    const weekday = date.getDay();
    const base = weekday === 0 || weekday === 6 ? 28 : 18;
    const dayTotal = base + Math.floor(Math.abs(Math.sin(offset * 1.7)) * 24);
    insert.run(day, "home", "home", "reader", Math.max(1, Math.round(dayTotal * 0.42)));
    insert.run(day, "archive", "archive", "reader", Math.max(1, Math.round(dayTotal * 0.26)));
    insert.run(day, "moments", "moments", "reader", Math.max(1, Math.round(dayTotal * 0.14)));
    insert.run(day, "about", "about", "reader", Math.max(1, Math.round(dayTotal * 0.08)));
    insert.run(day, "home", "home", "owner", 2 + (offset % 3));
    let remaining = Math.max(1, Math.round(dayTotal * 0.1));
    for (const [index, [, id]] of popular.entries()) {
      const views = Math.max(0, Math.round(remaining * (0.35 - index * 0.035) + Math.abs(Math.sin(offset + index)) * 3));
      if (views > 0) insert.run(day, "article", id, "reader", views);
      remaining -= views;
    }
    if (momentIds.length) insert.run(day, "moment", momentIds[offset % momentIds.length], "reader", 1 + Math.floor(Math.abs(Math.cos(offset)) * 4));
  }
}

function curateSessions(database: DatabaseContext, actorId: string) {
  const sqlite = database.sqlite;
  const timestamp = Date.now();
  sqlite.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(timestamp);
  const active = sqlite.prepare("SELECT id FROM sessions WHERE user_id = ? ORDER BY updated_at DESC").all(actorId) as { id: string }[];
  const devices = [
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36", "127.0.0.1", 0],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15", "103.151.172.34", 20],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1", "203.0.113.24", 75],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36 Edg/159.0.0.0", "192.168.1.23", 180],
    ["Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36", "198.51.100.18", 300],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36", "8.8.8.8", 540],
    ["Mozilla/5.0 (iPad; CPU OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1", "192.168.1.45", 880],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:134.0) Gecko/20100101 Firefox/134.0", "1.1.1.1", 1440],
    ["Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36", "114.114.114.114", 2100]
  ] as const;
  const update = sqlite.prepare("UPDATE sessions SET user_agent = ?, ip_address = ?, created_at = ?, updated_at = ?, expires_at = ? WHERE id = ?");
  for (const [index, row] of active.entries()) {
    const [agent, ip, minutes] = devices[index % devices.length];
    const created = timestamp - (minutes + 60 * 24) * 60_000;
    const updated = timestamp - (index === 0 ? 2 : minutes) * 60_000;
    update.run(agent, ip, created, updated, timestamp + 7 * 86_400_000, row.id);
  }
  // Keep a few expired devices so the "已过期" filter has something to show.
  const insertExpired = sqlite.prepare(`INSERT INTO sessions (id, token, user_id, expires_at, ip_address, user_agent, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  for (let index = 0; index < 6; index++) {
    const created = timestamp - (40 + index * 9) * 86_400_000;
    insertExpired.run(randomUUID(), `seed-expired-${randomBytes(16).toString("hex")}`, actorId, timestamp - (index + 1) * 86_400_000,
      index % 2 ? "192.168.1.99" : "203.0.113.77", devices[index % 4][0], created, created + 86_400_000);
  }
}

async function main() {
  const database = openDatabase(config.databasePath);
  try {
    const migration = applyMigrations(database);
    if (migration.adoptedLegacy) console.log("已将旧开发库的迁移记录登记为单一基线。");
    const owner = database.sqlite.prepare("SELECT a.user_id AS id, a.development_only AS dev FROM admin_owner a").get() as { id: string; dev: number } | undefined;
    if (!owner || !owner.dev) throw new Error("开发库缺少开发管理员，请先运行 npm run admin:dev。");
    const actorId = owner.id;
    console.log("正在清理旧的预览内容…");
    clearContent(database);
    console.log("正在生成图片并写入媒体库…");
    await seedMedia(database, actorId);
    const { categories, tags } = categoriesAndTags(database, actorId);
    console.log("正在创建文章与版本历史…");
    const seeded = await seedArticles(database, actorId, categories, tags);
    console.log("正在创建小记…");
    const publicMomentIds = await seedMoments(database, actorId);
    const aboutMarkdown = [
      "这里是 Limpid.Ink，至清的博客。写写作、排版、工具，也写一些日常里值得记下来的小事。",
      "",
      imagesMarkdown([use("about-studio", "安静的书房一角", "写字的地方")], "normal"),
      "",
      "## 写什么",
      "",
      "多数文章关于写作和网页，偶尔也会聊备份、自托管和一个人的项目。更新不固定，想写的时候就会写。",
      "",
      "## 这个站怎么搭",
      "",
      "Next.js + SQLite，所有内容都在一个数据库文件和图片目录里。没有外部服务，备份就是复制这两样东西。",
      "",
      "> 问渠那得清如许？为有源头活水来。",
      "> ——朱熹《观书有感》",
      "",
      "可以在[归档](/archive)里按年份慢慢翻，或者从[小记](/moments)看一些更短的片段。"
    ].join("\n");
    const saved = saveSettings({
      title: "Limpid.Ink",
      description: "记录写作、排版与自托管的个人博客。问渠那得清如许？为有源头活水来。",
      aboutMarkdown,
      lineBreaks: "preserve",
      pageViews: true,
      commentsEnabled: true,
      agentSkills: true,
      homeOrder: "updated",
      homeRecentCount: 8,
      homePinnedOrder: "custom",
      homePinnedIds: [seeded.flagshipId, seeded.scrollId, seeded.cjkId]
    }, 0, actorId, database);
    console.log(`设置已写入（版本 ${saved.version}）。`);
    console.log("正在创建评论…");
    await seedComments(database, actorId);
    seedViews(database, seeded.publishedIds, publicMomentIds);
    const keys = agentKeyService(database);
    keys.create({ name: "本地写作助手" }, actorId);
    keys.create({ name: "Claude Code 预览" }, actorId);
    curateSessions(database, actorId);
    database.sqlite.prepare("DELETE FROM undo_actions").run();
    const backup = await backupService(database, config).create(actorId);
    console.log(`完整备份已创建并校验：${backup.item.id}`);
    const counts = database.sqlite.prepare(`SELECT
      (SELECT count(*) FROM articles WHERE deleted_at IS NULL) AS articles,
      (SELECT count(*) FROM articles WHERE deleted_at IS NOT NULL) AS recycled_articles,
      (SELECT count(*) FROM article_revisions) AS revisions,
      (SELECT count(*) FROM moments WHERE deleted_at IS NULL) AS moments,
      (SELECT count(*) FROM comments) AS comments,
      (SELECT count(*) FROM media) AS media,
      (SELECT count(*) FROM sessions WHERE expires_at > ?) AS active_sessions`).get(Date.now()) as Record<string, number>;
    console.log(`预览数据已重建：${JSON.stringify(counts)}`);
    console.log(`开发数据库：${config.databasePath}`);
  } finally {
    database.sqlite.close();
  }
}

await main();
