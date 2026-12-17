/// <reference types="vitest/globals" />
import { randomBytes, randomUUID } from "node:crypto";
import path from "node:path";
import { scratch } from "./support/scratch";
import { openDatabase, applyMigrations, type DatabaseContext } from "../src/server/db";
import { initializeAdmin } from "../src/server/admin-account";
import { articleService } from "../src/server/articles";
import { listTaxonomy, pinyinKey, resolveTaxonomy, taxonomyOverview, taxonomyService } from "../src/server/taxonomy";
import { adminOverview } from "../src/server/overview";
import { publicSitemap, rssFeed } from "../src/server/public-output";
import { backupService } from "../src/server/backups";
import { undoService } from "../src/server/undo";
import { readConfig } from "../src/server/config";
import { draftValues, type ArticleData, type DraftInput } from "../src/lib/content";
import { likelyDuplicates, matchTerm, nameDistance } from "../src/lib/taxonomy";

let context: DatabaseContext;
let owner: string;
const config = () => readConfig({ APP_URL: "http://127.0.0.1:3000", DATABASE_PATH: context.filename, AUTH_SECRET: randomBytes(48).toString("base64url"), BACKUP_ROOT: path.join(path.dirname(context.filename), "backups"), RESTORE_ROOT: path.join(path.dirname(context.filename), "restores") });
beforeEach(async () => {
  context = openDatabase(path.join(scratch("taxonomy"), "blog.sqlite")); applyMigrations(context);
  owner = await initializeAdmin(context, { email: `owner-${randomBytes(6).toString("hex")}@example.test`, password: randomBytes(24).toString("base64url") });
});
afterEach(() => context.sqlite.close());

const service = () => taxonomyService(context);
const articles = () => articleService(context);
function write(fields: Partial<DraftInput> & { title: string }, publish = false): ArticleData {
  const created = articles().createArticle(owner);
  let article: ArticleData = articles().saveDraft(created.id, { ...draftValues(created.draft), markdown: "正文", slug: "", ...fields }, created.version, owner);
  if (publish) article = articles().publish(article.id, article.draft.id, article.version, owner);
  return article;
}

describe("新建", () => {
  it("网址名由名称生成，重名加序号；实际上相同的名称返回已有的那一个", () => {
    const docker = service().create({ kind: "tag", name: "Docker" }, owner);
    expect(docker).toMatchObject({ slug: "docker", existing: false });
    expect(service().create({ kind: "tag", name: "docker " }, owner)).toMatchObject({ id: docker.id, existing: true });
    expect(service().create({ kind: "tag", name: "Dock-er" }, owner)).toMatchObject({ id: docker.id, existing: true });
    expect(service().create({ kind: "tag", name: "自托管" }, owner).slug).toBe("zi-tuo-guan");
    // Another kind may share an address; the same kind gets a suffix.
    expect(service().create({ kind: "category", name: "Docker" }, owner).slug).toBe("docker");
    expect(service().create({ kind: "tag", name: "Docker 部署" }, owner).slug).toBe("docker-bu-shu");
    service().create({ kind: "tag", name: "写作" }, owner);
    expect(service().create({ kind: "tag", name: "写　作 2" }, owner).slug).toBe("xie-zuo-2");
    // A typed address is normalized and must be free.
    expect(service().create({ kind: "category", name: "设计", slug: "design" }, owner).slug).toBe("design");
    expect(() => service().create({ kind: "category", name: "排版", slug: "design" }, owner)).toThrow("已被别的分类使用");
  });

  it("新分类排在最后；不是作者不能新建", () => {
    const a = service().create({ kind: "category", name: "乙" }, owner);
    const b = service().create({ kind: "category", name: "甲" }, owner);
    expect(listTaxonomy(context).categories.map(item => item.id)).toEqual([a.id, b.id]);
    expect(() => service().create({ kind: "tag", name: "x" }, "someone-else")).toThrow(expect.objectContaining({ status: 403 }));
  });
});

describe("改名与网址名", () => {
  it("名称随时可改；没有公开文章在用时网址名可以改，有了以后固定；都可以撤销", () => {
    const tag = service().create({ kind: "tag", name: "旧名" }, owner);
    write({ title: "草稿", tagIds: [tag.id] });
    const renamed = service().change(tag.id, { kind: "tag", expectedVersion: 1, name: "新名", slug: "new-name" }, owner);
    expect(renamed.item).toEqual({ id: tag.id, name: "新名", slug: "new-name" });
    undoService(context).apply(renamed.undo!.id, owner);
    expect(listTaxonomy(context).tags.find(item => item.id === tag.id)).toMatchObject({ name: "旧名", slug: tag.slug });

    write({ title: "公开", tagIds: [tag.id] }, true);
    const version = taxonomyOverview(context).tags.find(item => item.id === tag.id)!.version;
    expect(() => service().change(tag.id, { kind: "tag", expectedVersion: version, slug: "moved" }, owner)).toThrow("已有公开文章在用");
    expect(service().change(tag.id, { kind: "tag", expectedVersion: version, name: "公开后改名" }, owner).item?.name).toBe("公开后改名");
    expect(() => service().change(tag.id, { kind: "tag", expectedVersion: 1, name: "过期" }, owner)).toThrow(expect.objectContaining({ status: 409 }));
  });
});

describe("排序", () => {
  it("按传入的顺序排，编辑器、侧栏、前台归档都用这个顺序；可以撤销", () => {
    const [a, b, c] = ["甲", "乙", "丙"].map(name => service().create({ kind: "category", name }, owner));
    for (const category of [a, b, c]) write({ title: `用 ${category.name}`, categoryId: category.id }, true);
    const result = service().order({ ids: [c.id, a.id, b.id] }, owner);
    expect(listTaxonomy(context).categories.map(item => item.name)).toEqual(["丙", "甲", "乙"]);
    expect(adminOverview(owner, context).categories.map(item => item.name)).toEqual(["丙", "甲", "乙"]);
    expect(articles().publicTaxonomy().categories.map(item => item.name)).toEqual(["丙", "甲", "乙"]);
    undoService(context).apply(result.undo!.id, owner);
    expect(listTaxonomy(context).categories.map(item => item.name)).toEqual(["甲", "乙", "丙"]);
    // The list must be exactly the live categories.
    expect(() => service().order({ ids: [a.id, b.id] }, owner)).toThrow("请刷新");
  });
});

describe("合并", () => {
  it("合并后所有读取都换成目标，旧网址名跳到新的；历史版本不改；撤销后恢复原样", async () => {
    // Names only near each other (one letter apart), so creating the second does not return the first.
    const nextjs = service().create({ kind: "tag", name: "NextJS" }, owner);
    const nextDot = service().create({ kind: "tag", name: "Next.js 框架", slug: "next-js" }, owner);
    const old = write({ title: "旧文", tagIds: [nextjs.id] }, true);
    const both = write({ title: "两个都有", tagIds: [nextjs.id, nextDot.id] }, true);
    write({ title: "新文", tagIds: [nextDot.id] }, true);
    const historyHash = articles().getAdminArticle(old.id).draft.hash;

    const merged = service().merge({ kind: "tag", ids: [nextjs.id], into: nextDot.id }, owner);
    expect(merged.item?.slug).toBe("next-js");

    // Public article, archive filters and counts, the editor's draft, the admin list, the sidebar.
    expect(articles().getPublicPost(old.slug).post?.tags.map(tag => tag.name)).toEqual(["Next.js 框架"]);
    expect(articles().getPublicPost(both.slug).post?.tags.map(tag => tag.name)).toEqual(["Next.js 框架"]);
    expect(articles().listPublicPosts({ category: "", tags: ["next-js"], month: "", q: "", order: "desc", page: 1 }).matched).toBe(3);
    expect(articles().listPublicPosts({ category: "", tags: [nextjs.slug], month: "", q: "", order: "desc", page: 1 }).matched).toBe(3);
    expect(articles().archiveRedirect({ category: "", tags: [nextjs.slug] })).toEqual({ category: "", tags: ["next-js"] });
    expect(articles().archiveRedirect({ category: "", tags: ["next-js"] })).toBeNull();
    expect(articles().publicTaxonomy().tags.map(tag => tag.slug)).toEqual(["next-js"]);
    expect(articles().getAdminArticle(old.id).draft.tagIds).toEqual([nextDot.id]);
    expect(articles().listAdminArticles().find(item => item.id === both.id)?.tags.map(tag => tag.name)).toEqual(["Next.js 框架"]);
    expect(adminOverview(owner, context).tags.find(tag => tag.id === nextDot.id)?.count).toBe(3);
    expect(adminOverview(owner, context).tags.some(tag => tag.id === nextjs.id)).toBe(false);
    expect(listTaxonomy(context).tags.map(tag => tag.id)).toEqual([nextDot.id]);
    expect(taxonomyOverview(context).tags.find(tag => tag.id === nextDot.id)).toMatchObject({ count: 3, publicCount: 3 });
    // RSS and the sitemap read public articles, which resolve the same way; the history is untouched.
    expect(await rssFeed(context, config())).toContain("旧文");
    expect(publicSitemap(context, config()).length).toBeGreaterThan(3);
    expect(articles().getAdminArticle(old.id).draft.hash).toBe(historyHash);
    // Publishing state does not change: merging rewrites no revision.
    expect(articles().getAdminArticle(old.id).status).toBe("published");
    // Saving the draft stores the target, not the alias.
    const saved = articles().saveDraft(old.id, { ...draftValues(articles().getAdminArticle(old.id).draft), tagIds: [nextjs.id] }, articles().getAdminArticle(old.id).version, owner);
    expect(saved.draft.tagIds).toEqual([nextDot.id]);

    undoService(context).apply(merged.undo!.id, owner);
    expect(articles().getPublicPost(both.slug).post?.tags.map(tag => tag.name)).toEqual(["Next.js 框架", "NextJS"]);
    expect(articles().archiveRedirect({ category: "", tags: [nextjs.slug] })).toBeNull();
  });

  it("合并链自动压平，不能合并到自己；合并到别名等于合并到它的目标；拆开后各自独立", () => {
    const [a, b, c] = ["甲", "乙", "丙"].map(name => service().create({ kind: "category", name }, owner));
    service().merge({ kind: "category", ids: [a.id], into: b.id }, owner);
    service().merge({ kind: "category", ids: [b.id], into: c.id }, owner);
    const rows = taxonomyOverview(context).categories;
    expect(rows.find(item => item.id === a.id)?.mergedInto).toBe(c.id);
    expect(rows.find(item => item.id === b.id)?.mergedInto).toBe(c.id);
    const d = service().create({ kind: "category", name: "丁" }, owner);
    service().merge({ kind: "category", ids: [d.id], into: a.id }, owner);
    expect(taxonomyOverview(context).categories.find(item => item.id === d.id)?.mergedInto).toBe(c.id);
    expect(() => service().merge({ kind: "category", ids: [c.id], into: c.id }, owner)).toThrow("没有要合并");
    const version = taxonomyOverview(context).categories.find(item => item.id === b.id)!.version;
    service().unmerge(b.id, { kind: "category", expectedVersion: version }, owner);
    expect(listTaxonomy(context).categories.map(item => item.name)).toEqual(["乙", "丙"]);
    expect(resolveTaxonomy(context).category(a.id)?.id).toBe(c.id);
  });

  it("前台归档的分类筛选：合并后的旧网址名跳到新的，计数包括别名", () => {
    const a = service().create({ kind: "category", name: "旧栏目", slug: "old-section" }, owner);
    const b = service().create({ kind: "category", name: "新栏目", slug: "new-section" }, owner);
    write({ title: "旧", categoryId: a.id }, true); write({ title: "新", categoryId: b.id }, true);
    service().merge({ kind: "category", ids: [a.id], into: b.id }, owner);
    expect(articles().archiveRedirect({ category: "old-section", tags: [] })).toEqual({ category: "new-section", tags: [] });
    expect(articles().listPublicPosts({ category: "new-section", tags: [], month: "", q: "", order: "desc", page: 1 }).matched).toBe(2);
    expect(articles().publicTaxonomy().categories.map(item => item.slug)).toEqual(["new-section"]);
  });

  it("数据检查：合并关系和分类顺序都有效", async () => {
    const [a, b] = ["甲", "乙"].map(name => service().create({ kind: "category", name }, owner));
    service().merge({ kind: "category", ids: [a.id], into: b.id }, owner);
    await expect(backupService(context, config()).check()).resolves.toMatchObject({ database: "ok" });
    context.sqlite.prepare("UPDATE categories SET merged_into = id WHERE id = ?").run(b.id);
    await expect(backupService(context, config()).check()).rejects.toMatchObject({ code: "TAXONOMY_MERGE_INVALID" });
    context.sqlite.prepare("UPDATE categories SET merged_into = NULL WHERE id = ?").run(b.id);
    context.sqlite.prepare("UPDATE categories SET position = 0").run();
    await expect(backupService(context, config()).check()).rejects.toMatchObject({ code: "CATEGORY_ORDER_INVALID" });
  });
});

describe("删除", () => {
  it("只能删除从没被用过的；可以撤销；被合并过来的不能直接删", () => {
    const used = service().create({ kind: "tag", name: "用过" }, owner);
    const unused = service().create({ kind: "tag", name: "没用过" }, owner);
    write({ title: "文章", tagIds: [used.id] });
    expect(() => service().remove({ kind: "tag", ids: [used.id] }, owner)).toThrow("不能删除");
    const removed = service().remove({ kind: "tag", ids: [unused.id] }, owner);
    expect(listTaxonomy(context).tags.some(item => item.id === unused.id)).toBe(false);
    undoService(context).apply(removed.undo!.id, owner);
    expect(listTaxonomy(context).tags.find(item => item.id === unused.id)?.name).toBe("没用过");
    const alias = service().create({ kind: "tag", name: "别名" }, owner);
    service().merge({ kind: "tag", ids: [alias.id], into: unused.id }, owner);
    expect(() => service().remove({ kind: "tag", ids: [unused.id] }, owner)).toThrow("拆开");
  });
});

describe("文章网址", () => {
  it("新文章按标题生成网址，标题变了跟着变；手改后不再跟随；清空改回自动；发布后固定", () => {
    let article = write({ title: "字体是文字的衣服" });
    expect(article.draft.slug).toBe("zi-ti-wen-zi-yi-fu"); expect(article.slugMode).toBe("auto");
    article = articles().saveDraft(article.id, { ...draftValues(article.draft), title: "重新开始写博客", slug: article.draft.slug }, article.version, owner);
    expect(article.draft.slug).toBe("chong-xin-kai-shi-xie-bo-ke");
    // Typing an address switches to manual.
    article = articles().saveDraft(article.id, { ...draftValues(article.draft), slug: "restart" }, article.version, owner);
    expect(article).toMatchObject({ slugMode: "manual", draft: { slug: "restart" } });
    article = articles().saveDraft(article.id, { ...draftValues(article.draft), title: "又换了标题" }, article.version, owner);
    expect(article.draft.slug).toBe("restart");
    // Clearing it goes back to auto.
    article = articles().saveDraft(article.id, { ...draftValues(article.draft), slug: "" }, article.version, owner);
    expect(article).toMatchObject({ slugMode: "auto", draft: { slug: "huan-le-biao-ti" } });
    // Or asking for auto explicitly.
    article = articles().saveDraft(article.id, { ...draftValues(article.draft), slug: "typed" }, article.version, owner);
    article = articles().saveDraft(article.id, { ...draftValues(article.draft), slug: "typed" }, article.version, owner, "auto");
    expect(article.draft.slug).toBe("huan-le-biao-ti");
    // Published: fixed, whatever the title or the mode says.
    article = articles().publish(article.id, article.draft.id, article.version, owner);
    expect(article.slugMode).toBe("manual");
    article = articles().saveDraft(article.id, { ...draftValues(article.draft), title: "发布后的新标题" }, article.version, owner, "auto");
    expect(article.draft.slug).toBe("huan-le-biao-ti");
  });

  it("自动网址重名时加序号，自己的序号保持不变；没有标题时保留占位网址", () => {
    const first = write({ title: "周记" });
    const second = write({ title: "周记" });
    expect([first.draft.slug, second.draft.slug]).toEqual(["zhou-ji", "zhou-ji-2"]);
    const again = articles().saveDraft(second.id, { ...draftValues(second.draft), markdown: "改了正文" }, second.version, owner);
    expect(again.draft.slug).toBe("zhou-ji-2");
    const empty = articles().createArticle(owner);
    expect(empty.draft.slug).toMatch(/^post-[0-9a-f]{8}$/);
    const untitled = articles().saveDraft(empty.id, { ...draftValues(empty.draft), markdown: "只有正文" }, empty.version, owner);
    expect(untitled.draft.slug).toBe(empty.draft.slug);
    // A typed address that another article uses is refused, not renamed.
    expect(() => articles().saveDraft(empty.id, { ...draftValues(untitled.draft), slug: "zhou-ji" }, untitled.version, owner)).toThrow(expect.objectContaining({ status: 409 }));
  });

  it("恢复历史版本可以撤销，草稿回到恢复之前", () => {
    let article = write({ title: "第一版" });
    const firstRevision = article.draft.id;
    article = articles().saveDraft(article.id, { ...draftValues(article.draft), title: "第二版" }, article.version, owner);
    const second = article.draft.id;
    const restored = articles().restore(article.id, firstRevision, article.version, owner);
    expect(restored.draft.title).toBe("第一版");
    undoService(context).apply(restored.undo!.id, owner);
    expect(articles().getAdminArticle(article.id).draft.id).toBe(second);
  });
});

describe("名称比较与匹配（前后端共用）", () => {
  const term = (name: string, slug = "") => ({ name, slug, key: name.normalize("NFKC").toLowerCase().replace(/[\s\-_.·]/g, ""), pinyin: pinyinKey(name) });
  it("拼音全拼与首字母都能匹配，开头匹配优先", () => {
    expect(pinyinKey("自托管")).toBe("zi tuo guan|ztg");
    expect(matchTerm(term("自托管", "zi-tuo-guan"), "ztg")).toBe(2);
    expect(matchTerm(term("自托管", "zi-tuo-guan"), "zituo")).toBe(2);
    expect(matchTerm(term("自托管", "zi-tuo-guan"), "托管")).toBe(1);
    expect(matchTerm(term("自托管", "zi-tuo-guan"), "#自")).toBe(2);
    expect(matchTerm(term("自托管", "zi-tuo-guan"), "备份")).toBe(0);
  });
  it("实际上相同、拼音相同、英文差一个字母算可能重复", () => {
    expect(nameDistance(term("Markdown"), term("Mark down"))).toBe("same");
    expect(nameDistance(term("自托管"), term("自拖管"))).toBe("near");
    expect(nameDistance(term("NextJS"), term("NextJ"))).toBe("near");
    expect(nameDistance(term("Rust"), term("Rest"))).toBeNull();
    expect(nameDistance(term("写作"), term("阅读"))).toBeNull();
    const groups = likelyDuplicates([
      { ...term("NextJS"), id: "1", version: 1, count: 2, publicCount: 2, references: 2, lastUsedAt: null, mergedInto: null },
      { ...term("Next.js"), id: "2", version: 1, count: 4, publicCount: 4, references: 4, lastUsedAt: null, mergedInto: null },
      { ...term("写作"), id: "3", version: 1, count: 1, publicCount: 1, references: 1, lastUsedAt: null, mergedInto: null }
    ]);
    expect(groups.map(group => group.map(item => item.name))).toEqual([["Next.js", "NextJS"]]);
  });
});

it("迁移：从未发布、仍用默认网址的旧草稿改为自动", () => {
  const legacy = articles().createArticle(owner);
  context.sqlite.prepare("UPDATE articles SET slug_mode = 'manual'").run();
  context.sqlite.exec("UPDATE `articles` SET `slug_mode` = 'auto' WHERE `first_published_at` IS NULL AND `draft_slug` GLOB 'post-[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]'");
  expect(articles().getAdminArticle(legacy.id).slugMode).toBe("auto");
  void randomUUID;
});
