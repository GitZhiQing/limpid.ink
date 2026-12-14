import { and, asc, desc, eq, isNull, not, or, sql } from "drizzle-orm";
import { mediaInTrash } from "./media";
import { getDatabase } from "./db";
import { adminOwner, articles, articleRevisions, categories, media, moments, tags } from "./db/schema";
import { AppError } from "./errors";
import { escapeLike } from "./articles";
import { SEARCH_LIMIT, SEARCH_QUERY_MAX, type SearchHit, type SearchResults } from "@/lib/search";

const day = (value: Date) => new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(value).replaceAll("/", ".");
/** A short window of `text` around the first match, so a hit deep in an article shows why it matched. */
function around(text: string, query: string, width = 36) {
  const flat = text.replace(/\s+/g, " ").trim();
  const at = flat.toLowerCase().indexOf(query.toLowerCase());
  if (at < 0) return flat.slice(0, width);
  const start = Math.max(0, at - Math.floor((width - query.length) / 2));
  return `${start > 0 ? "…" : ""}${flat.slice(start, start + width)}${start + width < flat.length ? "…" : ""}`;
}

/** Everything in the admin a keyword finds, a few of each kind: articles by title and draft text,
 *  moments by text, categories and tags by name or address, images by file name or description.
 *  Recycled articles and images are left out. The keyword is matched literally (LIKE, escaped). */
export function searchAdmin(input: string, actorId: string, context = getDatabase()): SearchResults {
  const db = context.db;
  if (!db.select().from(adminOwner).where(eq(adminOwner.userId, actorId)).get()) throw new AppError(403, "FORBIDDEN", "没有博客管理权限。");
  const query = input.trim().slice(0, SEARCH_QUERY_MAX);
  const empty: SearchResults = { query, articles: [], moments: [], categories: [], tags: [], media: [] };
  if (!query) return empty;
  const pattern = `%${escapeLike(query)}%`;
  const like = (column: Parameters<typeof sql>[1]) => sql`${column} LIKE ${pattern} ESCAPE '\\'`;
  // Title matches come before matches in the text, newest first within each.
  const titleFirst = sql`CASE WHEN ${like(articleRevisions.title)} THEN 0 ELSE 1 END`;

  const articleHits: SearchHit[] = db.select({ id: articles.id, title: articleRevisions.title, slug: articleRevisions.slug, text: articleRevisions.searchText, savedAt: articleRevisions.createdAt })
    .from(articles).innerJoin(articleRevisions, eq(articles.draftRevisionId, articleRevisions.id))
    .where(and(isNull(articles.deletedAt), or(like(articleRevisions.title), like(articleRevisions.searchText), like(articleRevisions.slug))))
    .orderBy(titleFirst, desc(articleRevisions.createdAt), asc(articles.id)).limit(SEARCH_LIMIT).all()
    .map(row => ({ id: row.id, title: row.title || "未命名草稿", detail: row.title.toLowerCase().includes(query.toLowerCase()) ? `/posts/${row.slug}` : around(row.text, query), href: `/admin/posts/${row.id}` }));

  const momentHits: SearchHit[] = db.select({ id: moments.id, text: moments.text, postedAt: moments.postedAt }).from(moments)
    .where(and(isNull(moments.deletedAt), like(moments.text))).orderBy(desc(moments.postedAt), asc(moments.id)).limit(SEARCH_LIMIT).all()
    .map(row => ({ id: row.id, title: around(row.text, query, 40), detail: day(row.postedAt), href: `/admin/moments?item=${row.id}` }));

  // Live items only. A category opens the articles in it; a tag its row in the tag table.
  const taxonomy = (table: typeof categories | typeof tags, kind: "category" | "tag") => db.select({ id: table.id, name: table.name, slug: table.slug }).from(table)
    .where(and(isNull(table.mergedInto), or(like(table.name), like(table.slug)))).orderBy(asc(table.name)).limit(SEARCH_LIMIT).all()
    .map(row => ({ id: row.id, title: kind === "tag" ? `#${row.name}` : row.name, detail: row.slug, href: kind === "category" ? `/admin/posts?category=${encodeURIComponent(row.slug)}` : `/admin/tags?item=tag:${row.id}` }));

  const mediaHits: SearchHit[] = db.select({ id: media.id, name: media.originalName, alt: media.alt, caption: media.caption }).from(media)
    .where(and(not(mediaInTrash), or(like(media.originalName), like(media.alt), like(media.caption))))
    .orderBy(desc(media.createdAt), asc(media.id)).limit(SEARCH_LIMIT).all()
    .map(row => ({ id: row.id, title: row.name, detail: row.alt || row.caption, href: `/admin/media?item=${row.id}` }));

  return { query, articles: articleHits, moments: momentHits, categories: taxonomy(categories, "category"), tags: taxonomy(tags, "tag"), media: mediaHits };
}
