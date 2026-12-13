import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { pinyin } from "pinyin-pro";
import { normalizeSlug, sameKey, slugFromTitle, uniqueSlug } from "@/lib/slug";
import {
  changeTermSchema, createTermSchema, deleteTermsSchema, mergeTermsSchema, orderCategoriesSchema, unmergeTermSchema,
  type Category, type TaxonomyOverview, type Term, type TermKind
} from "@/lib/taxonomy";
import type { TaxonomyItem } from "@/lib/content";
import type { TaxonomyUsage } from "@/lib/management";
import type { UndoToken } from "@/lib/undo";
import { getDatabase, type DatabaseContext } from "./db";
import { articles, categories, tags, articleRevisions, revisionTags, auditLog, adminOwner } from "./db/schema";
import { AppError, conflict, missing } from "./errors";
import { recordUndo } from "./undo";

/* Categories and tags (plan section 6).

   A merged item keeps its row and points at its target (`merged_into`, always one hop: merging into
   an item that was itself merged follows it, and anything merged into the source moves along). Old
   revisions are never rewritten. Every reader goes through `resolveTaxonomy()`: it turns a stored id
   into the live item, so the public article, the archive and its counts, RSS, the sitemap, the
   sidebar and the editor all agree. */

type Table = typeof categories | typeof tags;
const tableOf = (kind: TermKind): Table => kind === "category" ? categories : tags;
const word = (kind: TermKind) => kind === "category" ? "分类" : "标签";

/** Full pinyin and initials of a name, for matching what is typed in the tag input. */
export function pinyinKey(name: string) {
  const syllables = pinyin(name, { toneType: "none", type: "array", v: true, nonZh: "consecutive" }).map(item => item.toLowerCase().replace(/[^a-z0-9]/g, "")).filter(Boolean);
  return `${syllables.join(" ")}|${syllables.map(item => item[0]).join("")}`;
}

/** Stored ids to live items: each id maps to itself, or to the item it was merged into. */
export type Resolver = {
  category(id: string | null): TaxonomyItem | null;
  tags(ids: string[]): TaxonomyItem[];
  /** Every id (the live item and its aliases) that counts as `slug` when filtering. */
  categoryIds(slug: string): string[];
  tagIds(slug: string): string[];
  /** The live item an address stands for: itself, or the target of a merged one; null when unknown. */
  liveCategorySlug(slug: string): string | null;
  liveTagSlug(slug: string): string | null;
};
export function resolveTaxonomy(context: DatabaseContext = getDatabase()): Resolver {
  const read = (table: Table) => {
    const rows = context.db.select({ id: table.id, name: table.name, slug: table.slug, mergedInto: table.mergedInto }).from(table).all();
    const byId = new Map(rows.map(row => [row.id, row]));
    const live = (id: string | null) => {
      const row = id ? byId.get(id) : undefined;
      const target = row?.mergedInto ? byId.get(row.mergedInto) : row;
      return target ? { id: target.id, name: target.name, slug: target.slug } : null;
    };
    const bySlug = new Map(rows.map(row => [row.slug, row]));
    const idsFor = (slug: string) => {
      const target = live(bySlug.get(slug)?.id ?? null);
      return target ? rows.filter(row => row.id === target.id || row.mergedInto === target.id).map(row => row.id) : [];
    };
    return { live, idsFor, liveSlug: (slug: string) => live(bySlug.get(slug)?.id ?? null)?.slug ?? null };
  };
  const category = read(categories), tag = read(tags);
  return {
    category: id => category.live(id),
    tags(ids) {
      const seen = new Set<string>(), result: TaxonomyItem[] = [];
      for (const id of ids) { const item = tag.live(id); if (item && !seen.has(item.id)) { seen.add(item.id); result.push(item); } }
      return result.sort((a, b) => a.slug.localeCompare(b.slug));
    },
    categoryIds: category.idsFor, tagIds: tag.idsFor,
    liveCategorySlug: category.liveSlug, liveTagSlug: tag.liveSlug
  };
}

/** The live items an editor offers: categories in the owner's order, tags by name. */
export function listTaxonomy(context = getDatabase()) {
  return {
    categories: context.db.select({ id: categories.id, name: categories.name, slug: categories.slug }).from(categories).where(isNull(categories.mergedInto)).orderBy(asc(categories.position), asc(categories.name)).all(),
    tags: context.db.select({ id: tags.id, name: tags.name, slug: tags.slug }).from(tags).where(isNull(tags.mergedInto)).orderBy(asc(tags.name)).all()
  };
}

/** Everything the admin shows about categories and tags: counts (aliases included), last use, merges,
 *  and the keys the tag input matches by. */
export function taxonomyOverview(context = getDatabase()): TaxonomyOverview {
  // One item's numbers. Aliases (items merged into it) count toward it; articles in the recycle bin
  // do not count as in use.
  const numbers = (kind: TermKind, id: string) => {
    const table = kind === "category" ? "categories" : "tags";
    const family = `(SELECT id FROM ${table} WHERE id = @id OR merged_into = @id)`;
    const statements = kind === "category" ? {
      count: `SELECT count(*) AS n FROM articles a INNER JOIN article_revisions r ON r.id = a.draft_revision_id WHERE a.deleted_at IS NULL AND r.category_id IN ${family}`,
      publicCount: `SELECT count(*) AS n FROM articles a INNER JOIN article_revisions r ON r.id = a.published_revision_id WHERE r.category_id IN ${family}`,
      references: "SELECT count(*) AS n FROM article_revisions r WHERE r.category_id = @id",
      lastUsedAt: `SELECT max(r.created_at) AS n FROM articles a INNER JOIN article_revisions r ON r.id = a.draft_revision_id WHERE a.deleted_at IS NULL AND r.category_id IN ${family}`
    } : {
      count: `SELECT count(DISTINCT a.id) AS n FROM articles a INNER JOIN revision_tags rt ON rt.revision_id = a.draft_revision_id WHERE a.deleted_at IS NULL AND rt.tag_id IN ${family}`,
      publicCount: `SELECT count(DISTINCT a.id) AS n FROM articles a INNER JOIN revision_tags rt ON rt.revision_id = a.published_revision_id WHERE rt.tag_id IN ${family}`,
      references: "SELECT count(*) AS n FROM revision_tags rt WHERE rt.tag_id = @id",
      lastUsedAt: `SELECT max(r.created_at) AS n FROM articles a INNER JOIN article_revisions r ON r.id = a.draft_revision_id INNER JOIN revision_tags rt ON rt.revision_id = r.id WHERE a.deleted_at IS NULL AND rt.tag_id IN ${family}`
    };
    const get = (statement: string) => (context.sqlite.prepare(statement).get({ id }) as { n: number | null }).n;
    const lastUsed = get(statements.lastUsedAt);
    return { count: Number(get(statements.count)) || 0, publicCount: Number(get(statements.publicCount)) || 0, references: Number(get(statements.references)) || 0, lastUsedAt: lastUsed ? new Date(Number(lastUsed)).toISOString() : null };
  };
  const term = (kind: TermKind, row: { id: string; name: string; slug: string; version: number; mergedInto: string | null }): Term =>
    ({ ...row, ...numbers(kind, row.id), key: sameKey(row.name), pinyin: pinyinKey(row.name) });
  const categoryRows = context.db.select({ id: categories.id, name: categories.name, slug: categories.slug, version: categories.version, mergedInto: categories.mergedInto, position: categories.position }).from(categories).orderBy(asc(categories.position), asc(categories.name)).all();
  const tagRows = context.db.select({ id: tags.id, name: tags.name, slug: tags.slug, version: tags.version, mergedInto: tags.mergedInto }).from(tags).orderBy(asc(tags.name)).all();
  return {
    categories: categoryRows.map(({ position, ...row }): Category => ({ ...term("category", row), position })),
    tags: tagRows.map(row => term("tag", row))
  };
}

/** Articles whose draft, public version or history uses a category or tag (or one merged into it). */
export function taxonomyUsage(kind: TermKind, id: string, context = getDatabase()): TaxonomyUsage[] {
  z.object({ kind: z.enum(["category", "tag"]), id: z.uuid() }).parse({ kind, id });
  const table = tableOf(kind);
  const family = context.db.select({ id: table.id }).from(table).where(sql`${table.id} = ${id} OR ${table.mergedInto} = ${id}`).all().map(row => row.id);
  if (!family.length) return [];
  const rows = kind === "category"
    ? context.db.select({ articleId: articleRevisions.articleId, revisionId: articleRevisions.id }).from(articleRevisions).where(inArray(articleRevisions.categoryId, family)).all()
    : context.db.select({ articleId: articleRevisions.articleId, revisionId: articleRevisions.id }).from(revisionTags).innerJoin(articleRevisions, eq(revisionTags.revisionId, articleRevisions.id)).where(inArray(revisionTags.tagId, family)).all();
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

export type TermWrite<T = unknown> = { item?: T; undo?: UndoToken };

export function taxonomyService(context: DatabaseContext = getDatabase()) {
  const db = context.db;
  function owner(actorId: string) {
    if (!db.select().from(adminOwner).where(eq(adminOwner.userId, actorId)).get()) throw new AppError(403, "FORBIDDEN", "没有分类标签管理权限。");
  }
  function log(actorId: string, action: string, resourceId: string, details: Record<string, unknown> = {}) {
    db.insert(auditLog).values({ id: randomUUID(), actorId, action, resourceId, details: JSON.stringify(details), createdAt: new Date() }).run();
  }
  function row(kind: TermKind, id: string) {
    const table = tableOf(kind);
    const found = db.select().from(table).where(eq(table.id, id)).get();
    if (!found) throw missing(`${word(kind)}不存在。`);
    return found as typeof categories.$inferSelect & { position?: number };
  }
  const slugTaken = (kind: TermKind, slug: string, except?: string) => {
    const table = tableOf(kind);
    return !!db.select({ id: table.id }).from(table).where(except ? and(eq(table.slug, slug), ne(table.id, except)) : eq(table.slug, slug)).get();
  };
  /** Whether any public article (current public version) uses it, directly or through an alias. */
  function publiclyUsed(kind: TermKind, id: string) {
    const statement = kind === "category"
      ? "SELECT 1 FROM articles a INNER JOIN article_revisions r ON r.id = a.published_revision_id WHERE r.category_id IN (SELECT id FROM categories WHERE id = @id OR merged_into = @id) LIMIT 1"
      : "SELECT 1 FROM articles a INNER JOIN revision_tags rt ON rt.revision_id = a.published_revision_id WHERE rt.tag_id IN (SELECT id FROM tags WHERE id = @id OR merged_into = @id) LIMIT 1";
    return !!context.sqlite.prepare(statement).get({ id });
  }
  function referenced(kind: TermKind, id: string) {
    return kind === "category"
      ? !!db.select({ id: articleRevisions.id }).from(articleRevisions).where(eq(articleRevisions.categoryId, id)).get()
      : !!db.select({ id: revisionTags.revisionId }).from(revisionTags).where(eq(revisionTags.tagId, id)).get();
  }

  /** Create a category or tag. The address is made from the name when not given. A name that is
   *  really the same as a live item returns that item instead of creating a twin. */
  function create(input: unknown, actorId: string): TaxonomyItem & { version: number; existing: boolean } {
    const { kind, name, slug: given } = createTermSchema.parse(input);
    const table = tableOf(kind);
    return db.transaction(() => {
      owner(actorId);
      const key = sameKey(name);
      const twin = db.select().from(table).where(isNull(table.mergedInto)).all().find(item => sameKey(item.name) === key);
      if (twin) return { id: twin.id, name: twin.name, slug: twin.slug, version: twin.version, existing: true };
      let slug: string;
      if (given) {
        slug = normalizeSlug(given);
        if (slugTaken(kind, slug)) throw conflict(`网址名“${slug}”已被别的${word(kind)}使用。`, { field: "slug" });
      } else {
        slug = uniqueSlug(slugFromTitle(name) || normalizeSlug(name) || `${kind}-${randomUUID().slice(0, 6)}`, candidate => slugTaken(kind, candidate));
      }
      const id = randomUUID();
      if (kind === "category") {
        const last = db.select({ position: sql<number>`coalesce(max(${categories.position}), -1)` }).from(categories).get();
        db.insert(categories).values({ id, name, slug, version: 1, position: (last?.position ?? -1) + 1 }).run();
      } else db.insert(tags).values({ id, name, slug, version: 1 }).run();
      log(actorId, `${kind}.create`, id);
      return { id, name, slug, version: 1, existing: false };
    }, { behavior: "immediate" });
  }

  /** Rename, or change the address while no public article uses it. Undoable. */
  function change(id: string, input: unknown, actorId: string): TermWrite<TaxonomyItem> {
    const { kind, expectedVersion, name, slug } = changeTermSchema.parse(input);
    const table = tableOf(kind);
    return db.transaction(() => {
      owner(actorId);
      const before = row(kind, id);
      if (before.version !== expectedVersion) throw conflict(`${word(kind)}已被修改，请重新读取后再改。`, { currentVersion: before.version });
      const next = { name: name ?? before.name, slug: slug === undefined ? before.slug : normalizeSlug(slug) };
      if (!next.slug) throw new AppError(400, "INVALID_SLUG", "网址名不能为空。");
      if (next.name === before.name && next.slug === before.slug) return { item: { id, name: before.name, slug: before.slug } };
      if (next.slug !== before.slug) {
        if (publiclyUsed(kind, id)) throw conflict("已有公开文章在用，网址名不能再改。", { field: "slug" });
        if (slugTaken(kind, next.slug, id)) throw conflict(`网址名“${next.slug}”已被别的${word(kind)}使用。`, { field: "slug" });
      }
      db.update(table).set({ ...next, version: before.version + 1 }).where(eq(table.id, id)).run();
      log(actorId, `${kind}.rename`, id, { name: next.name !== before.name ? [before.name, next.name] : undefined, slug: next.slug !== before.slug ? [before.slug, next.slug] : undefined });
      const undo = recordUndo(context, { actorId, kind: `${kind}.change`, resourceId: id, before: { fields: { name: before.name, slug: before.slug } }, after: { fields: next } });
      return { item: { id, ...next }, undo };
    }, { behavior: "immediate" });
  }

  /** The owner's order of categories: `ids` from first to last (merged ones may be left out). */
  function order(input: unknown, actorId: string): TermWrite {
    const { ids } = orderCategoriesSchema.parse(input);
    return db.transaction(() => {
      owner(actorId);
      const rows = db.select({ id: categories.id, position: categories.position, mergedInto: categories.mergedInto }).from(categories).all();
      const liveIds = rows.filter(item => !item.mergedInto).map(item => item.id);
      if (new Set(ids).size !== ids.length || ids.length !== liveIds.length || !liveIds.every(id => ids.includes(id))) throw conflict("分类已有变化，请刷新后再排序。");
      const before = Object.fromEntries(rows.map(item => [item.id, item.position]));
      const after: Record<string, number> = {};
      ids.forEach((id, index) => { after[id] = index; });
      let next = ids.length;
      for (const item of rows.filter(entry => entry.mergedInto)) after[item.id] = next++;
      for (const [id, position] of Object.entries(after)) db.update(categories).set({ position }).where(eq(categories.id, id)).run();
      log(actorId, "category.order", "categories");
      return { undo: recordUndo(context, { actorId, kind: "category.order", resourceId: "categories", before: { fields: { positions: before } }, after: { fields: { positions: after } } }) };
    }, { behavior: "immediate" });
  }

  /** Merge `ids` into `into`. Undoable: undoing clears the merges this call made. */
  function merge(input: unknown, actorId: string): TermWrite<TaxonomyItem> {
    const { kind, ids, into } = mergeTermsSchema.parse(input);
    const table = tableOf(kind);
    return db.transaction(() => {
      owner(actorId);
      let target = row(kind, into);
      // Merging into an alias means merging into what it stands for.
      if (target.mergedInto) target = row(kind, target.mergedInto);
      const sources = [...new Set(ids)].filter(id => id !== target.id).map(id => row(kind, id));
      if (!sources.length) throw new AppError(400, "MERGE_NOTHING", "没有要合并的项目。");
      const changes: Record<string, string | null> = {};
      for (const source of sources) {
        changes[source.id] = source.mergedInto;
        // Anything already merged into this source now points straight at the target (one hop).
        for (const alias of db.select({ id: table.id, mergedInto: table.mergedInto }).from(table).where(eq(table.mergedInto, source.id)).all()) changes[alias.id] = alias.mergedInto;
      }
      for (const id of Object.keys(changes)) db.update(table).set({ mergedInto: target.id }).where(eq(table.id, id)).run();
      log(actorId, `${kind}.merge`, target.id, { from: sources.map(item => item.id) });
      const after = Object.fromEntries(Object.keys(changes).map(id => [id, target.id]));
      const undo = recordUndo(context, { actorId, kind: `${kind}.merge`, resourceId: target.id, before: { fields: { merged: changes } }, after: { fields: { merged: after } } });
      return { item: { id: target.id, name: target.name, slug: target.slug }, undo };
    }, { behavior: "immediate" });
  }

  /** Split a merged item off again: it is a live item of its own once more. */
  function unmerge(id: string, input: unknown, actorId: string): TermWrite<TaxonomyItem> {
    const { kind, expectedVersion } = unmergeTermSchema.parse(input);
    const table = tableOf(kind);
    return db.transaction(() => {
      owner(actorId);
      const before = row(kind, id);
      if (before.version !== expectedVersion) throw conflict(`${word(kind)}已被修改，请重新读取。`, { currentVersion: before.version });
      if (!before.mergedInto) return { item: { id, name: before.name, slug: before.slug } };
      db.update(table).set({ mergedInto: null, version: before.version + 1 }).where(eq(table.id, id)).run();
      log(actorId, `${kind}.unmerge`, id, { from: before.mergedInto });
      return { item: { id, name: before.name, slug: before.slug } };
    }, { behavior: "immediate" });
  }

  /** Delete items no revision has ever used. Merged items count as used by their target only if a
   *  revision refers to them, so an alias with no revisions behind it can go. Undoable. */
  function remove(input: unknown, actorId: string): TermWrite {
    const { kind, ids } = deleteTermsSchema.parse(input);
    const table = tableOf(kind);
    return db.transaction(() => {
      owner(actorId);
      const rows = [...new Set(ids)].map(id => row(kind, id));
      for (const item of rows) {
        if (referenced(kind, item.id)) throw conflict(`“${item.name}”还有文章（含草稿和历史版本）在用，不能删除，可以合并到别的${word(kind)}。`);
        if (db.select({ id: table.id }).from(table).where(eq(table.mergedInto, item.id)).get()) throw conflict(`有别的${word(kind)}合并到了“${item.name}”，先拆开或改为合并到别处。`);
      }
      for (const item of rows) db.delete(table).where(eq(table.id, item.id)).run();
      for (const item of rows) log(actorId, `${kind}.delete`, item.id);
      const undo = recordUndo(context, { actorId, kind: `${kind}.delete`, resourceId: rows[0].id, before: { fields: { rows: rows.map(item => ({ ...item })) } }, after: { fields: { rows: [] } } });
      return { undo };
    }, { behavior: "immediate" });
  }

  return { create, change, order, merge, unmerge, remove };
}

/* Compatibility for callers written before the service: content import creates by exact address. */
export function createTaxonomy(input: { kind: TermKind; name: string; slug: string }, context: DatabaseContext = getDatabase(), actorId?: string) {
  const table = tableOf(input.kind);
  const existing = context.db.select().from(table).where(eq(table.slug, input.slug)).get();
  if (existing) return { id: existing.id, name: existing.name, slug: existing.slug, version: existing.version };
  const id = randomUUID();
  context.db.transaction(() => {
    if (actorId && !context.db.select().from(adminOwner).where(eq(adminOwner.userId, actorId)).get()) throw new AppError(403, "FORBIDDEN", "没有分类标签管理权限。");
    if (input.kind === "category") {
      const last = context.db.select({ position: sql<number>`coalesce(max(${categories.position}), -1)` }).from(categories).get();
      context.db.insert(categories).values({ id, name: input.name, slug: input.slug, version: 1, position: (last?.position ?? -1) + 1 }).run();
    } else context.db.insert(tags).values({ id, name: input.name, slug: input.slug, version: 1 }).run();
    if (actorId) context.db.insert(auditLog).values({ id: randomUUID(), actorId, action: `${input.kind}.create`, resourceId: id, createdAt: new Date() }).run();
  }, { behavior: "immediate" });
  return { id, name: input.name, slug: input.slug, version: 1 };
}
