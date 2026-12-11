import { randomUUID } from "node:crypto";
import { asc, eq, inArray, sql } from "drizzle-orm";
import { taxonomySchema } from "@/lib/content";
import { type ManagedTaxonomy, type TaxonomyUsage } from "@/lib/management";
import { getDatabase, type DatabaseContext } from "./db";
import { articles, categories, tags, articleRevisions, revisionTags, auditLog, adminOwner } from "./db/schema";
import { AppError, conflict, missing } from "./errors";
import { z } from "zod";

export function listTaxonomy(context = getDatabase()) {
  return { categories: context.db.select().from(categories).orderBy(asc(categories.name)).all(), tags: context.db.select().from(tags).orderBy(asc(tags.name)).all() };
}
export function createTaxonomy(input: unknown, context: DatabaseContext = getDatabase(), actorId?: string) {
  const { kind, name, slug } = taxonomySchema.parse(input);
  const table = kind === "category" ? categories : tags;
  const item = { id: randomUUID(), name, slug, version: 1 };
  context.db.transaction(tx => {
    if (actorId && !tx.select().from(adminOwner).where(eq(adminOwner.userId, actorId)).get()) throw new AppError(403, "FORBIDDEN", "没有分类标签管理权限。");
    tx.insert(table).values(item).run();
    if (actorId) tx.insert(auditLog).values({ id: randomUUID(), actorId, action: `${kind}.create`, resourceId: item.id, createdAt: new Date() }).run();
  }, { behavior: "immediate" });
  return item;
}

export function managedTaxonomy(context = getDatabase()): ManagedTaxonomy {
  const db = context.db;
  return {
    categories: db.select({ id: categories.id, name: categories.name, slug: categories.slug, version: categories.version,
      references: sql<number>`(SELECT count(*) FROM article_revisions AS r WHERE r.category_id = categories.id)`,
      publishedReferences: sql<number>`(SELECT count(*) FROM articles AS a INNER JOIN article_revisions AS r ON a.published_revision_id = r.id WHERE r.category_id = categories.id)`
    }).from(categories).orderBy(asc(categories.name)).all(),
    tags: db.select({ id: tags.id, name: tags.name, slug: tags.slug, version: tags.version,
      references: sql<number>`(SELECT count(*) FROM revision_tags AS rt WHERE rt.tag_id = tags.id)`,
      publishedReferences: sql<number>`(SELECT count(*) FROM revision_tags AS rt INNER JOIN articles AS a ON a.published_revision_id = rt.revision_id WHERE rt.tag_id = tags.id)`
    }).from(tags).orderBy(asc(tags.name)).all()
  };
}

/** Articles whose draft, public version or history uses a category or tag, newest first, for the drawer.
 *  One entry per article, saying where it is used: "公开版", "草稿" or "仅历史版本". */
export function taxonomyUsage(kind: "category" | "tag", id: string, context = getDatabase()): TaxonomyUsage[] {
  z.object({ kind: z.enum(["category", "tag"]), id: z.uuid() }).parse({ kind, id });
  const rows = kind === "category"
    ? context.db.select({ articleId: articleRevisions.articleId, revisionId: articleRevisions.id }).from(articleRevisions).where(eq(articleRevisions.categoryId, id)).all()
    : context.db.select({ articleId: articleRevisions.articleId, revisionId: articleRevisions.id }).from(revisionTags).innerJoin(articleRevisions, eq(revisionTags.revisionId, articleRevisions.id)).where(eq(revisionTags.tagId, id)).all();
  const byArticle = new Map<string, Set<string>>();
  for (const row of rows) byArticle.set(row.articleId, (byArticle.get(row.articleId) ?? new Set()).add(row.revisionId));
  if (!byArticle.size) return [];
  const found = context.db.select({ id: articles.id, draftId: articles.draftRevisionId, publishedId: articles.publishedRevisionId, deletedAt: articles.deletedAt, title: articleRevisions.title, savedAt: articleRevisions.createdAt })
    .from(articles).innerJoin(articleRevisions, eq(articles.draftRevisionId, articleRevisions.id)).where(inArray(articles.id, [...byArticle.keys()])).all();
  const order: TaxonomyUsage["scope"][] = ["公开版", "草稿", "仅历史版本", "回收站"];
  return found.map((row): TaxonomyUsage => {
    const used = byArticle.get(row.id)!;
    const scope = row.deletedAt ? "回收站" : row.publishedId && used.has(row.publishedId) ? "公开版" : row.draftId && used.has(row.draftId) ? "草稿" : "仅历史版本";
    return { id: row.id, title: row.title || "未命名草稿", scope, revisions: used.size, savedAt: row.savedAt.toISOString() };
  }).sort((a, b) => order.indexOf(a.scope) - order.indexOf(b.scope) || b.savedAt.localeCompare(a.savedAt));
}

export function changeTaxonomy(kind: "category" | "tag", id: string, name: string | null, expectedVersion: number, actorId: string, context = getDatabase()) {
  z.object({ kind: z.enum(["category", "tag"]), id: z.uuid(), name: z.string().trim().min(1).max(40).nullable(), expectedVersion: z.number().int().positive() }).parse({ kind, id, name, expectedVersion });
  if (name !== null) name = name.trim();
  const table = kind === "category" ? categories : tags;
  context.db.transaction(tx => {
    if (!tx.select().from(adminOwner).where(eq(adminOwner.userId, actorId)).get()) throw new AppError(403, "FORBIDDEN", "没有分类标签管理权限。");
    const before = tx.select().from(table).where(eq(table.id, id)).get();
    if (!before) throw missing("分类或标签不存在。");
    if (before.version !== expectedVersion) throw conflict("名称已被更新，请重新读取后再修改。");
    if (name === null) {
      const referenced = kind === "category"
        ? tx.select({ id: articleRevisions.id }).from(articleRevisions).where(eq(articleRevisions.categoryId, id)).get()
        : tx.select({ id: revisionTags.revisionId }).from(revisionTags).where(eq(revisionTags.tagId, id)).get();
      if (referenced) throw conflict("仍有文章或历史版本引用此项，不能删除。显示名称可以修改，地址保持不变。");
      tx.delete(table).where(eq(table.id, id)).run();
    } else {
      if (before.name === name) return;
      tx.update(table).set({ name, version: before.version + 1 }).where(eq(table.id, id)).run();
    }
    tx.insert(auditLog).values({ id: randomUUID(), actorId, action: name === null ? `${kind}.delete` : `${kind}.rename`, resourceId: id, createdAt: new Date() }).run();
  }, { behavior: "immediate" });
  return managedTaxonomy(context);
}
