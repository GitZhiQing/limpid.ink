import { and, asc, desc, eq, inArray, isNotNull, isNull, not, sql, type SQL } from "drizzle-orm";
import { getDatabase, type DatabaseContext } from "./db";
import { adminOwner, articles, articleRevisions, auditLog, categories, media, moments, tags } from "./db/schema";
import { AppError } from "./errors";
import { bytesLabel } from "@/lib/media";
import { mediaInTrash } from "./media";
import { SIDEBAR_TAGS, type AdminOverview, type ArticleCounts, type TrashItem } from "@/lib/overview";

const momentDay = (value: Date) => new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(value).replaceAll("/", ".");
function owner(context: DatabaseContext, actorId: string) {
  if (!context.db.select().from(adminOwner).where(eq(adminOwner.userId, actorId)).get()) throw new AppError(403, "FORBIDDEN", "没有博客管理权限。");
}

/** The sidebar's numbers in one read: article states, moments, images, the recycle bin, categories
 *  and the most used tags. Counts look at the current drafts of articles not in the recycle bin,
 *  which is what the article list shows and filters by. */
export function adminOverview(actorId: string, context: DatabaseContext = getDatabase()): AdminOverview {
  owner(context, actorId);
  const db = context.db;
  const published = sql`(SELECT p.hash FROM article_revisions p WHERE p.id = articles.published_revision_id)`;
  const status = sql<keyof Omit<ArticleCounts, "all">>`CASE
    WHEN ${articles.publishedRevisionId} IS NULL THEN CASE WHEN ${articles.firstPublishedAt} IS NULL THEN 'draft' ELSE 'withdrawn' END
    WHEN ${articleRevisions.hash} = ${published} THEN 'published' ELSE 'changed' END`;
  const live = isNull(articles.deletedAt);
  const counts: ArticleCounts = { all: 0, draft: 0, published: 0, changed: 0, withdrawn: 0 };
  for (const row of db.select({ status, count: sql<number>`count(*)` }).from(articles).innerJoin(articleRevisions, eq(articles.draftRevisionId, articleRevisions.id)).where(live).groupBy(status).all()) {
    counts[row.status] = row.count; counts.all += row.count;
  }
  // Live items only; what was merged into an item counts toward it. Categories in the owner's order.
  const categoryCount = sql<number>`(SELECT count(*) FROM articles a INNER JOIN article_revisions r ON r.id = a.draft_revision_id WHERE a.deleted_at IS NULL AND r.category_id IN (SELECT id FROM categories AS alias WHERE alias.id = categories.id OR alias.merged_into = categories.id))`;
  const categoryRows = db.select({ id: categories.id, name: categories.name, slug: categories.slug, count: categoryCount }).from(categories).where(isNull(categories.mergedInto)).orderBy(asc(categories.position), asc(categories.name)).all();
  const tagCount = sql<number>`(SELECT count(DISTINCT a.id) FROM revision_tags rt INNER JOIN articles a ON a.draft_revision_id = rt.revision_id WHERE a.deleted_at IS NULL AND rt.tag_id IN (SELECT id FROM tags AS alias WHERE alias.id = tags.id OR alias.merged_into = tags.id))`;
  const tagRows = db.select({ id: tags.id, name: tags.name, slug: tags.slug, count: tagCount }).from(tags).where(isNull(tags.mergedInto)).orderBy(desc(tagCount), tags.name).all();
  const count = (table: typeof moments | typeof media, where?: SQL) => db.select({ n: sql<number>`count(*)` }).from(table).where(where).get()?.n ?? 0;
  const recycledArticles = db.select({ n: sql<number>`count(*)` }).from(articles).where(isNotNull(articles.deletedAt)).get()?.n ?? 0;
  return {
    articles: counts,
    moments: count(moments, isNull(moments.deletedAt)),
    media: count(media, not(mediaInTrash)),
    trash: recycledArticles + count(moments, isNotNull(moments.deletedAt)) + count(media, mediaInTrash),
    categories: categoryRows,
    tags: tagRows.filter(tag => tag.count > 0).slice(0, SIDEBAR_TAGS),
    tagTotal: tagRows.length
  };
}

/** Everything in the recycle bin, most recently moved in first: articles, moments and images. An
 *  image's moving-in time comes from the audit log. */
export function listTrash(actorId: string, context: DatabaseContext = getDatabase()): TrashItem[] {
  owner(context, actorId);
  const db = context.db;
  const articleItems: TrashItem[] = db.select({ id: articles.id, version: articles.version, title: articleRevisions.title, slug: articleRevisions.slug, deletedAt: articles.deletedAt, head: sql<string>`substr(${articleRevisions.markdown}, 1, 60)` })
    .from(articles).innerJoin(articleRevisions, eq(articles.draftRevisionId, articleRevisions.id)).where(isNotNull(articles.deletedAt)).all()
    .map(row => ({ kind: "article", id: row.id, version: row.version, title: row.title || row.head.replace(/\s+/g, " ").trim().slice(0, 30) || "未命名草稿", detail: `/posts/${row.slug}`, deletedAt: row.deletedAt?.toISOString() ?? null }));
  const momentItems: TrashItem[] = db.select().from(moments).where(isNotNull(moments.deletedAt)).all()
    .map(row => ({ kind: "moment", id: row.id, version: row.version, title: row.text.replace(/\s+/g, " ").trim().slice(0, 40) || "图片小记", detail: momentDay(row.postedAt), deletedAt: row.deletedAt!.toISOString() }));
  const images = db.select().from(media).where(mediaInTrash).all();
  const recycledAt = new Map(images.length ? db.select({ id: auditLog.resourceId, at: sql<number>`max(${auditLog.createdAt})` }).from(auditLog)
    .where(and(eq(auditLog.action, "media.recycle"), inArray(auditLog.resourceId, images.map(image => image.id)))).groupBy(auditLog.resourceId).all().map(row => [row.id, row.at]) : []);
  const mediaItems: TrashItem[] = images.map(row => {
    const at = recycledAt.get(row.id);
    return { kind: "media", id: row.id, version: row.version, title: row.originalName, detail: `${row.width} × ${row.height} · ${bytesLabel(row.bytes)}`, deletedAt: at ? new Date(at).toISOString() : null, ...(row.state === "purging" && { purging: true }) };
  });
  return [...articleItems, ...momentItems, ...mediaItems].sort((a, b) => (b.deletedAt ?? "").localeCompare(a.deletedAt ?? "") || a.title.localeCompare(b.title));
}
