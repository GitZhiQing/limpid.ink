import { createHash, randomUUID } from "node:crypto";
import { visit } from "unist-util-visit";
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { documentMediaIds, validateImageSource } from "./image-syntax";
import { assertMediaReady, setRevisionMedia } from "./media";
import { draftSchema, draftSignature, draftValues, type ArticleData, type ArticleListItem, type DraftInput, type PublicPost, type RevisionData, type RevisionSummary } from "@/lib/content";
import { type ArchiveFilters } from "@/lib/archive";
import { getDatabase, type DatabaseContext } from "./db";
import { adminOwner, articles, articleRevisions, auditLog, categories, redirects, revisionTags, tags } from "./db/schema";
import { AppError, conflict, missing } from "./errors";
import { searchText, validateMarkdown } from "./markdown";
import { diffLines, mergeDrafts } from "@/lib/revision-diff";
import type { WithUndo } from "@/lib/undo";
import { publishFields, recordUndo } from "./undo";
import { resolveTaxonomy } from "./taxonomy";
import { slugFromTitle, uniqueSlug } from "@/lib/slug";
import type { SlugMode } from "@/lib/content";
import { orderPinned, type HomeOrder, type HomePinned, type PinnedOrder } from "@/lib/home";

const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const iso = (date: Date | null) => date?.toISOString() ?? null;
export const escapeLike = (text: string) => text.replace(/[\\%_]/g, "\\$&");

export function articleService(context: DatabaseContext = getDatabase()) {
  const db = context.db;
  function assertOwner(actorId: string) {
    if (!db.select().from(adminOwner).where(eq(adminOwner.userId, actorId)).get()) throw new AppError(403, "FORBIDDEN", "没有博客管理权限。");
  }
  function article(id: string, allowRecycled = false) {
    const row = db.select().from(articles).where(eq(articles.id, id)).get();
    if (!row) throw missing("没有找到这篇文章。");
    if (row.deletedAt && !allowRecycled) throw new AppError(409, "ARTICLE_RECYCLED", "这篇文章在回收站中，请先恢复再编辑。");
    return row;
  }
  function assertVersion(row: typeof articles.$inferSelect, expected: number) {
    if (row.version !== expected) throw conflict(undefined, { currentVersion: row.version });
  }
  function revision(id: string) {
    const row = db.select().from(articleRevisions).where(eq(articleRevisions.id, id)).get();
    if (!row) throw missing("没有找到该内容版本。");
    return row;
  }
  function tagIdsFor(id: string) {
    return db.select({ id: revisionTags.tagId }).from(revisionTags).where(eq(revisionTags.revisionId, id)).all().map(row => row.id);
  }
  function tagsFor(id: string, resolver = resolveTaxonomy(context)) {
    return resolver.tags(tagIdsFor(id));
  }
  function revisionData(row: typeof articleRevisions.$inferSelect, resolver = resolveTaxonomy(context)): RevisionData {
    return {
      id: row.id, number: row.number, title: row.title, slug: row.slug, markdown: row.markdown,
      categoryId: resolver.category(row.categoryId)?.id ?? null, tagIds: tagsFor(row.id, resolver).map(tag => tag.id).sort(), pinned: row.pinned,
      publishedAt: iso(row.publishedAt), createdAt: row.createdAt.toISOString(), hash: row.hash
    };
  }
  function checkReferences(input: DraftInput) {
    if (input.categoryId && !db.select({ id: categories.id }).from(categories).where(eq(categories.id, input.categoryId)).get()) throw new AppError(400, "INVALID_CATEGORY", "所选分类不存在。");
    if (input.tagIds.length && db.select({ id: tags.id }).from(tags).where(inArray(tags.id, input.tagIds)).all().length !== input.tagIds.length) throw new AppError(400, "INVALID_TAG", "部分标签不存在。");
  }
  /** The draft with merged categories and tags replaced by what they were merged into. */
  function resolveDraft(input: DraftInput): DraftInput {
    const resolver = resolveTaxonomy(context);
    return { ...input, categoryId: input.categoryId ? resolver.category(input.categoryId)?.id ?? input.categoryId : null, tagIds: [...new Set(input.tagIds.map(id => resolver.tags([id])[0]?.id ?? id))].sort() };
  }
  const slugTaken = (slug: string, id: string) =>
    !!db.select({ id: articles.id }).from(articles).where(and(ne(articles.id, id), or(eq(articles.slug, slug), eq(articles.draftSlug, slug)))).get()
    || !!db.select().from(redirects).where(and(eq(redirects.fromSlug, slug), ne(redirects.articleId, id))).get();
  /** The address an auto draft gets from its title: unique among other articles and redirects; the
   *  article's own current address is kept when the title still leads to it. */
  function autoSlug(title: string, id: string, current: string) {
    const base = slugFromTitle(title) || `post-${id.slice(0, 8)}`;
    if (current === base || current.startsWith(`${base}-`) && /^\d+$/.test(current.slice(base.length + 1)) && !slugTaken(current, id)) return current;
    return uniqueSlug(base, candidate => slugTaken(candidate, id));
  }
  function checkSlug(slug: string, id: string) {
    const collision = db.select({ id: articles.id }).from(articles).where(and(ne(articles.id, id), or(eq(articles.slug, slug), eq(articles.draftSlug, slug)))).get();
    const redirect = db.select().from(redirects).where(eq(redirects.fromSlug, slug)).get();
    const owner = collision?.id ?? (redirect && redirect.articleId !== id ? redirect.articleId : null);
    if (!owner) return;
    const title = db.select({ title: articleRevisions.title }).from(articles).innerJoin(articleRevisions, eq(articles.draftRevisionId, articleRevisions.id)).where(eq(articles.id, owner)).get()?.title;
    throw conflict(collision ? `已被《${title || "未命名草稿"}》使用。` : `是《${title || "未命名草稿"}》的旧地址，会跳到它那里。`, { field: "slug" });
  }
  function log(actorId: string, action: string, resourceId: string, details: Record<string, unknown> = {}) {
    db.insert(auditLog).values({ id: randomUUID(), actorId, action, resourceId, details: JSON.stringify(details), createdAt: new Date() }).run();
  }
  function newRevision(id: string, input: DraftInput, actorId: string, plain: string) {
    const last = db.select({ number: articleRevisions.number }).from(articleRevisions).where(eq(articleRevisions.articleId, id)).orderBy(desc(articleRevisions.number)).get();
    const row = {
      id: randomUUID(), articleId: id, number: (last?.number ?? 0) + 1,
      title: input.title, slug: input.slug, markdown: input.markdown, searchText: plain,
      categoryId: input.categoryId, pinned: input.pinned,
      publishedAt: input.publishedAt ? new Date(input.publishedAt) : null,
      hash: digest(draftSignature(input)),
      contentHash: digest(JSON.stringify({ title: input.title, markdown: input.markdown, categoryId: input.categoryId, tagIds: input.tagIds })),
      createdBy: actorId, createdAt: new Date()
    };
    db.insert(articleRevisions).values(row).run();
    if (input.tagIds.length) db.insert(revisionTags).values(input.tagIds.map(tagId => ({ revisionId: row.id, tagId }))).run();
    setRevisionMedia(context, row.id, documentMediaIds(validateMarkdown(input.markdown)));
    return row;
  }

  function getAdminArticle(id: string): ArticleData {
    const row = article(id, true);
    if (!row.draftRevisionId) throw new AppError(500, "INCONSISTENT_ARTICLE", "文章缺少草稿版本。");
    const draft = revision(row.draftRevisionId);
    if (draft.articleId !== id) throw new AppError(500, "INCONSISTENT_ARTICLE", "文章版本关联异常。");
    const publicRevision = row.publishedRevisionId ? revision(row.publishedRevisionId) : null;
    const status = publicRevision ? draft.hash === publicRevision.hash ? "published" : "changed" : row.firstPublishedAt ? "withdrawn" : "draft";
    return { id, version: row.version, slug: row.slug, commentsEnabled: row.commentsEnabled, draft: revisionData(draft), publishedRevisionId: row.publishedRevisionId, firstPublishedAt: iso(row.firstPublishedAt), publicUpdatedAt: iso(row.publicUpdatedAt), status, deletedAt: iso(row.deletedAt), slugMode: row.slugMode };
  }

  // Recycling hides an unpublished article from the library. Every revision, the audit trail and the
  // stable slug are kept, so restoring brings it back exactly as it was.
  function recycle(id: string, expectedVersion: number, actorId: string): WithUndo<ArticleData> {
    const undo = db.transaction(() => {
      assertOwner(actorId);
      const row = article(id, true);
      if (row.deletedAt) return undefined;
      assertVersion(row, expectedVersion);
      if (row.publishedRevisionId) throw conflict("已发布的文章需要先撤回，才能移到回收站。");
      const deletedAt = new Date();
      db.update(articles).set({ deletedAt, version: row.version + 1 }).where(eq(articles.id, id)).run();
      log(actorId, "article.recycle", id);
      return recordUndo(context, { actorId, kind: "article.recycle", resourceId: id, before: { fields: { deletedAt: null } }, after: { fields: { deletedAt: deletedAt.getTime() } } });
    }, { behavior: "immediate" });
    return { ...getAdminArticle(id), ...(undo && { undo }) };
  }
  function restoreFromRecycle(id: string, expectedVersion: number, actorId: string) {
    db.transaction(() => {
      assertOwner(actorId);
      const row = article(id, true);
      if (!row.deletedAt) return;
      assertVersion(row, expectedVersion);
      db.update(articles).set({ deletedAt: null, version: row.version + 1 }).where(eq(articles.id, id)).run();
      log(actorId, "article.recover", id);
    }, { behavior: "immediate" });
    return getAdminArticle(id);
  }

  function createArticle(actorId: string) {
    const id = randomUUID();
    // A placeholder address until the title gives it one (the draft is 'auto').
    const input = draftSchema.parse({ title: "", slug: `post-${id.slice(0, 8)}`, markdown: "" });
    db.transaction(() => {
      assertOwner(actorId);
      db.insert(articles).values({ id, slug: input.slug, draftSlug: input.slug, slugMode: "auto", createdAt: new Date() }).run();
      const draft = newRevision(id, input, actorId, "");
      db.update(articles).set({ draftRevisionId: draft.id }).where(eq(articles.id, id)).run();
      log(actorId, "article.create", id);
    }, { behavior: "immediate" });
    return getAdminArticle(id);
  }

  /** Save the draft. The address: in 'auto' mode (and never published) it is made from the title; an
   *  empty address switches back to 'auto'; anything typed is kept and switches to 'manual'. */
  function saveDraft(id: string, input: unknown, expectedVersion: number, actorId: string, requestedMode?: SlugMode) {
    const raw = draftSchema.extend({ slug: draftSchema.shape.slug.or(draftSchema.shape.title.max(0)) }).parse(input);
    const plain = searchText(raw.markdown); // Derive before the write transaction; no network or rendering wait inside it.
    db.transaction(() => {
      assertOwner(actorId);
      const row = article(id);
      assertVersion(row, expectedVersion);
      const published = !!row.firstPublishedAt;
      const mode: SlugMode = published ? "manual" : !raw.slug ? "auto" : requestedMode ?? (raw.slug === row.draftSlug ? row.slugMode : "manual");
      const slug = mode === "auto" ? autoSlug(raw.title, id, row.draftSlug) : raw.slug || row.draftSlug;
      const parsed = resolveDraft(draftSchema.parse({ ...raw, slug }));
      checkReferences(parsed);
      checkSlug(parsed.slug, id);
      const unchanged = row.draftRevisionId && revision(row.draftRevisionId).hash === digest(draftSignature(parsed));
      if (unchanged && mode === row.slugMode) return;
      if (unchanged) { db.update(articles).set({ slugMode: mode, version: row.version + 1 }).where(eq(articles.id, id)).run(); return; }
      const draft = newRevision(id, parsed, actorId, plain);
      db.update(articles).set({ draftRevisionId: draft.id, draftSlug: parsed.slug, slugMode: mode, version: row.version + 1 }).where(eq(articles.id, id)).run();
      log(actorId, "article.save", id, { revisionId: draft.id, number: draft.number });
    }, { behavior: "immediate" });
    return getAdminArticle(id);
  }

  function publish(id: string, revisionId: string, expectedVersion: number, actorId: string): WithUndo<ArticleData> {
    const undo = db.transaction(() => {
      assertOwner(actorId);
      const row = article(id);
      if (row.publishedRevisionId === revisionId && row.draftRevisionId === revisionId && row.version === expectedVersion + 1) return undefined;
      assertVersion(row, expectedVersion);
      if (row.draftRevisionId !== revisionId) throw conflict("待发布版本不是当前草稿，请重新预览并确认。");
      const draft = revision(revisionId);
      if (draft.articleId !== id) throw missing();
      if (!draft.title.trim() || !draft.markdown.trim()) throw new AppError(400, "INCOMPLETE_ARTICLE", "发布前请填写标题和 Markdown 正文。");
      const input = revisionData(draft);
      checkReferences(input); checkSlug(draft.slug, id);
      const tree = validateMarkdown(draft.markdown);
      const ids = documentMediaIds(tree);
      assertMediaReady(context, ids);
      setRevisionMedia(context, draft.id, ids);
      // A local relative image cannot be served from an unprotected public directory.
      visit(tree, "image", image => { validateImageSource(image.url, true); });
      const now = new Date();
      const firstPublishedAt = row.firstPublishedAt ?? draft.publishedAt ?? now;
      if (firstPublishedAt > now) throw new AppError(400, "SCHEDULING_DISABLED", "第一版不支持定时发布，请选择当前或过去的发布时间。");
      // What the publish does to redirects, so undoing it can put them back exactly.
      const redirectsRemoved: { fromSlug: string; createdAt: number }[] = [];
      const redirectsAdded: string[] = [];
      if (row.slug !== draft.slug) {
        const reclaimed = db.select().from(redirects).where(and(eq(redirects.fromSlug, draft.slug), eq(redirects.articleId, id))).get();
        if (reclaimed) {
          redirectsRemoved.push({ fromSlug: reclaimed.fromSlug, createdAt: reclaimed.createdAt.getTime() });
          db.delete(redirects).where(eq(redirects.fromSlug, reclaimed.fromSlug)).run();
        }
        if (row.firstPublishedAt && db.insert(redirects).values({ fromSlug: row.slug, articleId: id, createdAt: now }).onConflictDoNothing().run().changes) redirectsAdded.push(row.slug);
      }
      db.update(articles).set({
        slug: draft.slug, publishedRevisionId: revisionId, version: row.version + 1, firstPublishedAt, slugMode: "manual",
        publicUpdatedAt: row.publicContentHash === draft.contentHash ? row.publicUpdatedAt ?? now : now,
        publicContentHash: draft.contentHash, pinned: draft.pinned
      }).where(eq(articles.id, id)).run();
      log(actorId, "article.publish", id, { revisionId });
      return recordUndo(context, { actorId, kind: "article.publish", resourceId: id, before: { fields: publishFields(row), extra: { redirectsRemoved } }, after: { fields: publishFields(article(id)), extra: { redirectsAdded } } });
    }, { behavior: "immediate" });
    return { ...getAdminArticle(id), ...(undo && { undo }) };
  }

  function unpublish(id: string, expectedVersion: number, actorId: string): WithUndo<ArticleData> {
    const undo = db.transaction(() => {
      assertOwner(actorId);
      const row = article(id);
      if (!row.publishedRevisionId && row.version === expectedVersion + 1) return undefined;
      assertVersion(row, expectedVersion);
      if (!row.publishedRevisionId) return undefined;
      db.update(articles).set({ publishedRevisionId: null, version: row.version + 1 }).where(eq(articles.id, id)).run();
      log(actorId, "article.unpublish", id);
      return recordUndo(context, { actorId, kind: "article.unpublish", resourceId: id, before: { fields: { publishedRevisionId: row.publishedRevisionId }, extra: { slug: row.slug } }, after: { fields: { publishedRevisionId: null } } });
    }, { behavior: "immediate" });
    return { ...getAdminArticle(id), ...(undo && { undo }) };
  }

  function restore(id: string, revisionId: string, expectedVersion: number, actorId: string): WithUndo<ArticleData> {
    const old = revision(revisionId);
    if (old.articleId !== id) throw missing();
    const values = draftSchema.parse(draftValues(revisionData(old)));
    const plain = searchText(values.markdown);
    const undo = db.transaction(() => {
      assertOwner(actorId);
      const row = article(id); assertVersion(row, expectedVersion);
      checkReferences(values); checkSlug(values.slug, id);
      const draft = newRevision(id, values, actorId, plain);
      // A restored version keeps its own address; it no longer follows the title.
      db.update(articles).set({ draftRevisionId: draft.id, draftSlug: values.slug, slugMode: "manual", version: row.version + 1 }).where(eq(articles.id, id)).run();
      log(actorId, "article.restore", id, { fromRevisionId: revisionId, toRevisionId: draft.id });
      return recordUndo(context, { actorId, kind: "article.restore", resourceId: id, before: { fields: { draftRevisionId: row.draftRevisionId }, extra: { draftSlug: row.draftSlug, slugMode: row.slugMode } }, after: { fields: { draftRevisionId: draft.id } } });
    }, { behavior: "immediate" });
    return { ...getAdminArticle(id), undo };
  }

  function listRevisions(id: string, before = Number.MAX_SAFE_INTEGER, limit = 30) {
    const row = article(id);
    const found = db.select({ id: articleRevisions.id, number: articleRevisions.number, title: articleRevisions.title, slug: articleRevisions.slug, createdAt: articleRevisions.createdAt }).from(articleRevisions).where(and(eq(articleRevisions.articleId, id), sql`${articleRevisions.number} < ${before}`)).orderBy(desc(articleRevisions.number)).limit(Math.min(50, Math.max(1, limit)) + 1).all();
    const hasMore = found.length > limit;
    const items: RevisionSummary[] = found.slice(0, limit).map(item => ({ ...item, createdAt: item.createdAt.toISOString(), published: item.id === row.publishedRevisionId }));
    return { items, nextBefore: hasMore ? items.at(-1)?.number ?? null : null };
  }

  function plainExcerpt(markdown: string) {
    return markdown.replace(/```[\s\S]*?(```|$)/g, " ").replace(/!\[[^\]]*\]\([^)]*\)|::+[^\n]*/g, " ").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/^[\s>#*+\-\d.]+/gm, "").replace(/[*_`~$\\]/g, "").replace(/\s+/g, " ").trim().slice(0, 90);
  }
  function listAdminArticles(keyword = "", status = "all"): ArticleListItem[] {
    const published = alias(articleRevisions, "public_revision");
    const conditions: SQL[] = [status === "recycled" ? isNotNull(articles.deletedAt) : isNull(articles.deletedAt)];
    if (keyword.trim()) conditions.push(sql`${articleRevisions.title} LIKE ${`%${escapeLike(keyword.trim().slice(0, 100))}%`} ESCAPE '\\'`);
    // Only the head of the draft is read: enough for two lines of excerpt in the list.
    const head = sql<string>`substr(${articleRevisions.markdown}, 1, 400)`;
    // Length of the draft's plain text without whitespace, counted in SQLite so the text never leaves it.
    const characters = sql<number>`length(replace(replace(replace(replace(${articleRevisions.searchText}, ' ', ''), char(10), ''), char(13), ''), char(9), ''))`;
    const rows = db.select({ row: articles, title: articleRevisions.title, hash: articleRevisions.hash, draftSlug: articleRevisions.slug, savedAt: articleRevisions.createdAt, publicHash: published.hash, head, draftId: articleRevisions.id, draftNumber: articleRevisions.number, categoryId: articleRevisions.categoryId, pinned: articleRevisions.pinned, characters }).from(articles).innerJoin(articleRevisions, eq(articles.draftRevisionId, articleRevisions.id)).leftJoin(published, eq(articles.publishedRevisionId, published.id)).where(and(...conditions)).orderBy(desc(articleRevisions.createdAt), asc(articles.id)).all();
    const resolve = resolveTaxonomy(context);
    // One lookup of tag links for the whole page; names come from the resolver (merges applied).
    const tagRows = rows.length ? db.select({ revisionId: revisionTags.revisionId, id: revisionTags.tagId }).from(revisionTags).where(inArray(revisionTags.revisionId, rows.map(item => item.draftId))).all() : [];
    const tagsByRevision = new Map<string, string[]>();
    for (const item of tagRows) tagsByRevision.set(item.revisionId, [...(tagsByRevision.get(item.revisionId) ?? []), item.id]);
    return rows.map(({ row, title, hash, publicHash, draftSlug, savedAt, head, draftId, draftNumber, categoryId, pinned, characters }): ArticleListItem => ({
      id: row.id, version: row.version, slug: row.slug, title, draftSlug, savedAt: savedAt.toISOString(), excerpt: plainExcerpt(head ?? ""),
      firstPublishedAt: iso(row.firstPublishedAt), publicUpdatedAt: iso(row.publicUpdatedAt), publishedRevisionId: row.publishedRevisionId, deletedAt: iso(row.deletedAt), slugMode: row.slugMode,
      status: publicHash ? hash === publicHash ? "published" : "changed" : row.firstPublishedAt ? "withdrawn" : "draft",
      draftNumber, pinned, characters: Number(characters) || 0,
      category: resolve.category(categoryId),
      tags: resolve.tags(tagsByRevision.get(draftId) ?? [])
    })).filter(item => status === "all" || status === "recycled" || item.status === status);
  }

  function publicRows(conditions: SQL[] = []) {
    return db.select({ row: articles, revision: articleRevisions }).from(articles).innerJoin(articleRevisions, and(eq(articles.publishedRevisionId, articleRevisions.id), eq(articles.id, articleRevisions.articleId))).where(and(isNotNull(articles.publishedRevisionId), ...conditions));
  }
  function toPublic(found: { row: typeof articles.$inferSelect; revision: typeof articleRevisions.$inferSelect }, resolve = resolveTaxonomy(context)): PublicPost {
    const { row, revision: content } = found;
    if (!row.firstPublishedAt || !row.publicUpdatedAt) throw new AppError(500, "INCONSISTENT_ARTICLE", "公开文章日期异常。");
    return { slug: row.slug, title: content.title, markdown: content.markdown, publishedAt: row.firstPublishedAt.toISOString(), updatedAt: row.publicUpdatedAt.toISOString(), pinned: row.pinned, category: resolve.category(content.categoryId), tags: tagsFor(content.id, resolve) };
  }
  function getPublicPost(slug: string) {
    const found = publicRows([eq(articles.slug, slug)]).get();
    if (found) return { post: toPublic(found), commentsEnabled: found.row.commentsEnabled, redirect: null };
    const old = db.select().from(redirects).where(eq(redirects.fromSlug, slug)).get();
    if (old) {
      const target = publicRows([eq(articles.id, old.articleId)]).get();
      if (target) return { post: null, redirect: target.row.slug };
    }
    throw missing("文章不存在或尚未公开。");
  }
  /** The article at a public address, current or retired, published or not; null when there is none. */
  function articleIdForSlug(slug: string) {
    const current = db.select({ id: articles.id }).from(articles).where(eq(articles.slug, slug)).get();
    if (current) return current.id;
    return db.select({ id: redirects.articleId }).from(redirects).where(eq(redirects.fromSlug, slug)).get()?.id ?? null;
  }
  type PublicPostFilters = Pick<ArchiveFilters, "category" | "tags" | "month" | "q">;
  function publicConditions(filters: PublicPostFilters, resolve: ReturnType<typeof resolveTaxonomy>) {
    const conditions: SQL[] = [];
    const none = sql`0`;
    if (filters.category) {
      const ids = resolve.categoryIds(filters.category);
      conditions.push(ids.length ? inArray(articleRevisions.categoryId, ids) : none);
    }
    for (const tag of filters.tags) {
      const ids = resolve.tagIds(tag);
      conditions.push(ids.length ? sql`EXISTS (SELECT 1 FROM ${revisionTags} WHERE ${revisionTags.revisionId} = ${articleRevisions.id} AND ${inArray(revisionTags.tagId, ids)})` : none);
    }
    if (filters.month) conditions.push(sql`strftime('%Y-%m', ${articles.firstPublishedAt} / 1000, 'unixepoch', '+8 hours') = ${filters.month}`);
    if (filters.q) {
      const pattern = `%${escapeLike(filters.q)}%`;
      conditions.push(sql`(${articleRevisions.title} LIKE ${pattern} ESCAPE '\\' OR ${articleRevisions.searchText} LIKE ${pattern} ESCAPE '\\' OR EXISTS (SELECT 1 FROM ${revisionTags} INNER JOIN ${tags} ON ${tags.id} = ${revisionTags.tagId} WHERE ${revisionTags.revisionId} = ${articleRevisions.id} AND ${tags.name} LIKE ${pattern} ESCAPE '\\'))`);
    }
    return conditions;
  }
  function countPublicPosts(conditions: SQL[]) {
    return db.select({ count: sql<number>`count(*)` }).from(articles).innerJoin(articleRevisions, and(eq(articles.publishedRevisionId, articleRevisions.id), eq(articles.id, articleRevisions.articleId))).where(and(isNotNull(articles.publishedRevisionId), ...conditions)).get()?.count ?? 0;
  }
  /** Matching articles per displayed year (Beijing time), for the archive's year headings. */
  function countPublicPostsByYear(conditions: SQL[]) {
    const year = sql<string>`strftime('%Y', ${articles.firstPublishedAt} / 1000, 'unixepoch', '+8 hours')`;
    const rows = db.select({ year, count: sql<number>`count(*)` }).from(articles).innerJoin(articleRevisions, and(eq(articles.publishedRevisionId, articleRevisions.id), eq(articles.id, articleRevisions.articleId))).where(and(isNotNull(articles.publishedRevisionId), ...conditions)).groupBy(year).all();
    return Object.fromEntries(rows.flatMap(row => row.year ? [[row.year, row.count]] : []));
  }
  function listPublicPosts(filters: ArchiveFilters, limit = 30) {
    const resolve = resolveTaxonomy(context);
    const conditions = publicConditions(filters, resolve);
    const matched = countPublicPosts(conditions);
    const total = countPublicPosts([]);
    const pageSize = Math.min(100, Math.max(1, limit));
    const pages = Math.max(1, Math.ceil(matched / pageSize));
    const page = Math.min(filters.page, pages);
    const order = filters.order === "asc" ? asc(articles.firstPublishedAt) : desc(articles.firstPublishedAt);
    const items = publicRows(conditions).orderBy(order, asc(articles.id)).limit(pageSize).offset((page - 1) * pageSize).all().map(found => toPublic(found, resolve));
    return { items, matched, total, page, pages, yearCounts: countPublicPostsByYear(conditions) };
  }
  /** A page of public posts in publication order for callers that need an empty page past the end
      rather than the archive's return to the last page. */
  function searchPublicPosts(filters: { category: string; tag: string; month: string; q: string; page: number; limit: number }) {
    const resolve = resolveTaxonomy(context);
    const conditions = publicConditions({ ...filters, tags: filters.tag ? [filters.tag] : [] }, resolve);
    const matched = countPublicPosts(conditions);
    const pages = Math.max(1, Math.ceil(matched / filters.limit));
    const items = filters.page > pages ? [] : publicRows(conditions).orderBy(desc(articles.firstPublishedAt), asc(articles.id))
      .limit(filters.limit).offset((filters.page - 1) * filters.limit).all().map(found => toPublic(found, resolve));
    return { items, matched, page: filters.page, pages };
  }
  /** The home page: every pinned public article in the pinned order, then `recentLimit` of the rest,
   *  newest first by update or by first publication. */
  function homePosts({ recentLimit = 5, order = "updated", pinnedOrder = "updated", pinnedIds = [] }: { recentLimit?: number; order?: HomeOrder; pinnedOrder?: PinnedOrder; pinnedIds?: string[] } = {}) {
    const resolve = resolveTaxonomy(context);
    const pinned = orderPinned(publicRows([eq(articles.pinned, true)]).all().map(found => ({ ...dates(found.row), post: toPublic(found, resolve) })), pinnedOrder, pinnedIds).map(item => item.post);
    const date = order === "published" ? articles.firstPublishedAt : articles.publicUpdatedAt;
    const recent = publicRows([eq(articles.pinned, false)]).orderBy(desc(date), asc(articles.id)).limit(recentLimit).all().map(found => toPublic(found, resolve));
    return { pinned, recent };
  }
  /** The pinned public articles, for the home settings to list and put in order. */
  function homePinned(): HomePinned[] {
    return publicRows([eq(articles.pinned, true)]).all().map(({ row, revision }) => ({ ...dates(row), title: revision.title }));
  }
  function dates(row: typeof articles.$inferSelect) {
    return { id: row.id, publishedAt: row.firstPublishedAt!.toISOString(), updatedAt: row.publicUpdatedAt!.toISOString() };
  }
  /** What the archive can filter by: categories and tags some public article uses (merged ones shown
   *  as their targets), categories in the owner's order, tags by name; and the months. */
  function publicTaxonomy() {
    const resolve = resolveTaxonomy(context);
    const used = db.select({ categoryId: articleRevisions.categoryId, revisionId: articleRevisions.id }).from(articles).innerJoin(articleRevisions, eq(articles.publishedRevisionId, articleRevisions.id)).all();
    const categoryIds = new Set(used.map(row => resolve.category(row.categoryId)?.id).filter((id): id is string => !!id));
    const tagIds = used.length ? db.select({ id: revisionTags.tagId }).from(revisionTags).where(inArray(revisionTags.revisionId, used.map(row => row.revisionId))).all().map(row => row.id) : [];
    const usedTags = resolve.tags([...new Set(tagIds)]).sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
    const usedCategories = categoryIds.size ? db.select({ id: categories.id, name: categories.name, slug: categories.slug }).from(categories).where(inArray(categories.id, [...categoryIds])).orderBy(asc(categories.position), asc(categories.name)).all() : [];
    const months = db.selectDistinct({ month: sql<string>`strftime('%Y-%m', ${articles.firstPublishedAt} / 1000, 'unixepoch', '+8 hours')` }).from(articles).where(isNotNull(articles.publishedRevisionId)).orderBy(desc(articles.firstPublishedAt)).all().map(row => row.month);
    return { categories: usedCategories, tags: usedTags, months };
  }

  function compare(id: string, from: string, to: string, actor: string) {
    assertOwner(actor); const before = revision(from), after = revision(to);
    if (before.articleId !== id || after.articleId !== id) throw missing("版本不属于这篇文章。");
    return { before: revisionData(before), after: revisionData(after), parts: diffLines(before.markdown, after.markdown) };
  }
  function mergePreview(id: string, baseRevisionId: string, localDraft: unknown, actor: string) {
    assertOwner(actor); const old = revision(baseRevisionId); if (old.articleId !== id) throw missing("合并基础版本不存在。");
    const current = getAdminArticle(id);
    return { current, base: revisionData(old), plan: mergeDrafts(draftValues(revisionData(old)), draftSchema.parse(localDraft), draftValues(current.draft)) };
  }
  function mergeSave(id: string, baseRevisionId: string, draft: unknown, expectedVersion: number, actor: string) {
    return db.transaction(() => { assertOwner(actor); if (revision(baseRevisionId).articleId !== id) throw missing(); const result = saveDraft(id, draft, expectedVersion, actor); log(actor, "article.merge", id, { fromRevisionId: baseRevisionId, toRevisionId: result.draft.id }); return result; }, { behavior: "immediate" });
  }
  /** Where archive addresses lead after merges: the live address for each, or null when unchanged
   *  or unknown. */
  function archiveRedirect(filters: { category: string; tags: string[] }) {
    const resolve = resolveTaxonomy(context);
    const category = filters.category ? resolve.liveCategorySlug(filters.category) : null;
    const tagSlugs = filters.tags.map(slug => resolve.liveTagSlug(slug) ?? slug);
    const changed = (category !== null && category !== filters.category) || tagSlugs.some((slug, index) => slug !== filters.tags[index]);
    return changed ? { category: category ?? filters.category, tags: [...new Set(tagSlugs)].sort() } : null;
  }
  return { archiveRedirect, getAdminArticle, createArticle, saveDraft, publish, unpublish, restore, recycle, restoreFromRecycle, listRevisions, listAdminArticles, getPublicPost, articleIdForSlug, listPublicPosts, searchPublicPosts, homePosts, homePinned, publicTaxonomy, compare, mergePreview, mergeSave };
}
