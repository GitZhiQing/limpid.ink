import { createHash, randomUUID } from "node:crypto";
import { visit } from "unist-util-visit";
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { documentMediaIds, validateImageSource } from "./image-syntax";
import { assertMediaReady, setRevisionMedia } from "./media";
import { draftSchema, draftSignature, draftValues, type ArticleData, type ArticleListItem, type DraftInput, type HomeCandidate, type PublicPost, type RevisionData, type RevisionSummary } from "@/lib/content";
import { type ArchiveFilters } from "@/lib/archive";
import { getDatabase, type DatabaseContext } from "./db";
import { adminOwner, articles, articleRevisions, auditLog, categories, redirects, revisionTags, tags } from "./db/schema";
import { AppError, conflict, missing } from "./errors";
import { searchText, validateMarkdown } from "./markdown";
import { diffLines, mergeDrafts } from "@/lib/revision-diff";
import type { WithUndo } from "@/lib/undo";
import { publishFields, recordUndo } from "./undo";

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
  function tagsFor(id: string) {
    return db.select({ id: tags.id, name: tags.name, slug: tags.slug }).from(revisionTags).innerJoin(tags, eq(revisionTags.tagId, tags.id)).where(eq(revisionTags.revisionId, id)).orderBy(asc(tags.slug)).all();
  }
  function revisionData(row: typeof articleRevisions.$inferSelect): RevisionData {
    return {
      id: row.id, number: row.number, title: row.title, slug: row.slug, markdown: row.markdown,
      categoryId: row.categoryId, tagIds: tagsFor(row.id).map(tag => tag.id).sort(), pinned: row.pinned,
      publishedAt: iso(row.publishedAt), createdAt: row.createdAt.toISOString(), hash: row.hash
    };
  }
  function checkReferences(input: DraftInput) {
    if (input.categoryId && !db.select({ id: categories.id }).from(categories).where(eq(categories.id, input.categoryId)).get()) throw new AppError(400, "INVALID_CATEGORY", "所选分类不存在。");
    if (input.tagIds.length && db.select({ id: tags.id }).from(tags).where(inArray(tags.id, input.tagIds)).all().length !== input.tagIds.length) throw new AppError(400, "INVALID_TAG", "部分标签不存在。");
  }
  function checkSlug(slug: string, id: string) {
    const collision = db.select({ id: articles.id }).from(articles).where(and(ne(articles.id, id), or(eq(articles.slug, slug), eq(articles.draftSlug, slug)))).get();
    const redirect = db.select().from(redirects).where(eq(redirects.fromSlug, slug)).get();
    if (collision || (redirect && redirect.articleId !== id)) throw conflict("该文章地址已被文章或旧地址重定向占用。");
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
    return { id, version: row.version, slug: row.slug, draft: revisionData(draft), publishedRevisionId: row.publishedRevisionId, firstPublishedAt: iso(row.firstPublishedAt), publicUpdatedAt: iso(row.publicUpdatedAt), status, deletedAt: iso(row.deletedAt) };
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
    const input = draftSchema.parse({ title: "", slug: `post-${id.slice(0, 8)}`, markdown: "" });
    db.transaction(() => {
      assertOwner(actorId);
      db.insert(articles).values({ id, slug: input.slug, draftSlug: input.slug, createdAt: new Date() }).run();
      const draft = newRevision(id, input, actorId, "");
      db.update(articles).set({ draftRevisionId: draft.id }).where(eq(articles.id, id)).run();
      log(actorId, "article.create", id);
    }, { behavior: "immediate" });
    return getAdminArticle(id);
  }

  function saveDraft(id: string, input: unknown, expectedVersion: number, actorId: string) {
    const parsed = draftSchema.parse(input);
    const plain = searchText(parsed.markdown); // Derive before the write transaction; no network or rendering wait inside it.
    db.transaction(() => {
      assertOwner(actorId);
      const row = article(id);
      assertVersion(row, expectedVersion);
      checkReferences(parsed);
      checkSlug(parsed.slug, id);
      if (row.draftRevisionId && revision(row.draftRevisionId).hash === digest(draftSignature(parsed))) return;
      const draft = newRevision(id, parsed, actorId, plain);
      db.update(articles).set({ draftRevisionId: draft.id, draftSlug: parsed.slug, version: row.version + 1 }).where(eq(articles.id, id)).run();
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
        slug: draft.slug, publishedRevisionId: revisionId, version: row.version + 1, firstPublishedAt,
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

  function restore(id: string, revisionId: string, expectedVersion: number, actorId: string) {
    const old = revision(revisionId);
    if (old.articleId !== id) throw missing();
    const values = draftSchema.parse(draftValues(revisionData(old)));
    const plain = searchText(values.markdown);
    db.transaction(() => {
      assertOwner(actorId);
      const row = article(id); assertVersion(row, expectedVersion);
      checkReferences(values); checkSlug(values.slug, id);
      const draft = newRevision(id, values, actorId, plain);
      db.update(articles).set({ draftRevisionId: draft.id, draftSlug: values.slug, version: row.version + 1 }).where(eq(articles.id, id)).run();
      log(actorId, "article.restore", id, { fromRevisionId: revisionId, toRevisionId: draft.id });
    }, { behavior: "immediate" });
    return getAdminArticle(id);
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
      .replace(/^[\s>#*+\-\d.]+/gm, "").replace(/[*_`~$\\]/g, "").replace(/\s+/g, " ").trim().slice(0, 40);
  }
  function listAdminArticles(keyword = "", status = "all"): ArticleListItem[] {
    const published = alias(articleRevisions, "public_revision");
    const conditions: SQL[] = [status === "recycled" ? isNotNull(articles.deletedAt) : isNull(articles.deletedAt)];
    if (keyword.trim()) conditions.push(sql`${articleRevisions.title} LIKE ${`%${escapeLike(keyword.trim().slice(0, 100))}%`} ESCAPE '\\'`);
    // Only the head of the draft is read: enough to recognise an untitled draft in the list.
    const head = sql<string>`substr(${articleRevisions.markdown}, 1, 160)`;
    // Length of the draft's plain text without whitespace, counted in SQLite so the text never leaves it.
    const characters = sql<number>`length(replace(replace(replace(replace(${articleRevisions.searchText}, ' ', ''), char(10), ''), char(13), ''), char(9), ''))`;
    const rows = db.select({ row: articles, title: articleRevisions.title, hash: articleRevisions.hash, draftSlug: articleRevisions.slug, savedAt: articleRevisions.createdAt, publicHash: published.hash, head, draftId: articleRevisions.id, draftNumber: articleRevisions.number, categoryId: articleRevisions.categoryId, pinned: articleRevisions.pinned, characters }).from(articles).innerJoin(articleRevisions, eq(articles.draftRevisionId, articleRevisions.id)).leftJoin(published, eq(articles.publishedRevisionId, published.id)).where(and(...conditions)).orderBy(desc(articleRevisions.createdAt), asc(articles.id)).all();
    // Two lookups for the whole page instead of one per row.
    const categoryNames = new Map(db.select({ id: categories.id, name: categories.name, slug: categories.slug }).from(categories).all().map(item => [item.id, item]));
    const tagRows = rows.length ? db.select({ revisionId: revisionTags.revisionId, id: tags.id, name: tags.name, slug: tags.slug }).from(revisionTags).innerJoin(tags, eq(revisionTags.tagId, tags.id)).where(inArray(revisionTags.revisionId, rows.map(item => item.draftId))).orderBy(asc(tags.slug)).all() : [];
    const tagsByRevision = new Map<string, typeof tagRows>();
    for (const item of tagRows) tagsByRevision.set(item.revisionId, [...(tagsByRevision.get(item.revisionId) ?? []), item]);
    return rows.map(({ row, title, hash, publicHash, draftSlug, savedAt, head, draftId, draftNumber, categoryId, pinned, characters }): ArticleListItem => ({
      id: row.id, version: row.version, slug: row.slug, title, draftSlug, savedAt: savedAt.toISOString(), excerpt: plainExcerpt(head ?? ""),
      firstPublishedAt: iso(row.firstPublishedAt), publicUpdatedAt: iso(row.publicUpdatedAt), publishedRevisionId: row.publishedRevisionId, deletedAt: iso(row.deletedAt),
      status: publicHash ? hash === publicHash ? "published" : "changed" : row.firstPublishedAt ? "withdrawn" : "draft",
      draftNumber, pinned, characters: Number(characters) || 0,
      category: categoryId ? categoryNames.get(categoryId) ?? null : null,
      tags: (tagsByRevision.get(draftId) ?? []).map(({ id, name, slug }) => ({ id, name, slug }))
    })).filter(item => status === "all" || status === "recycled" || item.status === status);
  }

  function publicRows(conditions: SQL[] = []) {
    return db.select({ row: articles, revision: articleRevisions }).from(articles).innerJoin(articleRevisions, and(eq(articles.publishedRevisionId, articleRevisions.id), eq(articles.id, articleRevisions.articleId))).where(and(isNotNull(articles.publishedRevisionId), ...conditions));
  }
  function toPublic(found: { row: typeof articles.$inferSelect; revision: typeof articleRevisions.$inferSelect }): PublicPost {
    const { row, revision: content } = found;
    if (!row.firstPublishedAt || !row.publicUpdatedAt) throw new AppError(500, "INCONSISTENT_ARTICLE", "公开文章日期异常。");
    const category = content.categoryId ? db.select().from(categories).where(eq(categories.id, content.categoryId)).get() ?? null : null;
    return { slug: row.slug, title: content.title, markdown: content.markdown, publishedAt: row.firstPublishedAt.toISOString(), updatedAt: row.publicUpdatedAt.toISOString(), pinned: row.pinned, category, tags: tagsFor(content.id) };
  }
  function getPublicPost(slug: string) {
    const found = publicRows([eq(articles.slug, slug)]).get();
    if (found) return { post: toPublic(found), redirect: null };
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
  function listPublicPosts(filters: ArchiveFilters, limit = 30) {
    const conditions: SQL[] = [];
    if (filters.category) conditions.push(sql`EXISTS (SELECT 1 FROM ${categories} WHERE ${categories.id} = ${articleRevisions.categoryId} AND ${categories.slug} = ${filters.category})`);
    for (const tag of filters.tags) conditions.push(sql`EXISTS (SELECT 1 FROM ${revisionTags} INNER JOIN ${tags} ON ${tags.id} = ${revisionTags.tagId} WHERE ${revisionTags.revisionId} = ${articleRevisions.id} AND ${tags.slug} = ${tag})`);
    if (filters.month) conditions.push(sql`strftime('%Y-%m', ${articles.firstPublishedAt} / 1000, 'unixepoch', '+8 hours') = ${filters.month}`);
    if (filters.q) {
      const pattern = `%${escapeLike(filters.q)}%`;
      conditions.push(sql`(${articleRevisions.title} LIKE ${pattern} ESCAPE '\\' OR ${articleRevisions.searchText} LIKE ${pattern} ESCAPE '\\' OR EXISTS (SELECT 1 FROM ${revisionTags} INNER JOIN ${tags} ON ${tags.id} = ${revisionTags.tagId} WHERE ${revisionTags.revisionId} = ${articleRevisions.id} AND ${tags.name} LIKE ${pattern} ESCAPE '\\'))`);
    }
    const count = (extra: SQL[]) => db.select({ count: sql<number>`count(*)` }).from(articles).innerJoin(articleRevisions, and(eq(articles.publishedRevisionId, articleRevisions.id), eq(articles.id, articleRevisions.articleId))).where(and(isNotNull(articles.publishedRevisionId), ...extra)).get()?.count ?? 0;
    const matched = count(conditions);
    const total = count([]);
    const pageSize = Math.min(100, Math.max(1, limit));
    const pages = Math.max(1, Math.ceil(matched / pageSize));
    const page = Math.min(filters.page, pages);
    const order = filters.order === "asc" ? asc(articles.firstPublishedAt) : desc(articles.firstPublishedAt);
    const items = publicRows(conditions).orderBy(order, asc(articles.id)).limit(pageSize).offset((page - 1) * pageSize).all().map(toPublic);
    return { items, matched, total, page, pages };
  }
  /** What the settings page needs to show the home page for any pair of counts: public articles newest
   *  first (enough to fill the largest counts) with their pin flag. The client applies homePosts' rule. */
  function homeCandidates(): HomeCandidate[] {
    const rows = publicRows().orderBy(desc(articles.publicUpdatedAt), asc(articles.id)).limit(40).all();
    const pinnedRows = publicRows([eq(articles.pinned, true)]).orderBy(desc(articles.publicUpdatedAt), asc(articles.id)).limit(10).all();
    const seen = new Set<string>();
    return [...pinnedRows, ...rows].filter(({ row }) => !seen.has(row.id) && !!seen.add(row.id))
      .map(({ row, revision }) => ({ id: row.id, title: revision.title, pinned: row.pinned, updatedAt: row.publicUpdatedAt!.toISOString() }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
  }
  function homePosts(pinnedLimit = 1, recentLimit = 5) {
    const pinned = publicRows([eq(articles.pinned, true)]).orderBy(desc(articles.publicUpdatedAt), asc(articles.id)).limit(pinnedLimit).all().map(toPublic);
    const conditions: SQL[] = pinned.length ? [sql`${articles.slug} NOT IN (${sql.join(pinned.map(post => sql`${post.slug}`), sql`, `)})`] : [];
    const recent = publicRows(conditions).orderBy(desc(articles.publicUpdatedAt), asc(articles.id)).limit(recentLimit).all().map(toPublic);
    return { pinned, recent };
  }
  function publicTaxonomy() {
    const usedCategories = db.selectDistinct({ id: categories.id, name: categories.name, slug: categories.slug }).from(categories).innerJoin(articleRevisions, eq(categories.id, articleRevisions.categoryId)).innerJoin(articles, eq(articles.publishedRevisionId, articleRevisions.id)).orderBy(asc(categories.name)).all();
    const usedTags = db.selectDistinct({ id: tags.id, name: tags.name, slug: tags.slug }).from(tags).innerJoin(revisionTags, eq(tags.id, revisionTags.tagId)).innerJoin(articles, eq(articles.publishedRevisionId, revisionTags.revisionId)).orderBy(asc(tags.name)).all();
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
  return { getAdminArticle, createArticle, saveDraft, publish, unpublish, restore, recycle, restoreFromRecycle, listRevisions, listAdminArticles, getPublicPost, articleIdForSlug, listPublicPosts, homePosts, homeCandidates, publicTaxonomy, compare, mergePreview, mergeSave };
}
