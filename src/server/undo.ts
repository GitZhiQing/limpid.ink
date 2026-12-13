import { randomUUID } from "node:crypto";
import { and, eq, lt, ne, or } from "drizzle-orm";
import { z } from "zod";
import { getDatabase, type DatabaseContext } from "./db";
import { adminOwner, articles, auditLog, media, redirects, undoActions } from "./db/schema";
import { AppError, conflict, missing } from "./errors";
import type { UndoToken } from "@/lib/undo";

/** How long the server accepts an undo. The page offers it for 8 seconds; the rest is slack for a slow
 *  network or a tab that was in the background. */
export const UNDO_WINDOW_MS = 60_000;

type Fields = Record<string, unknown>;
type Snapshot = { fields: Fields; extra?: Record<string, unknown> };
type Handler = {
  /** The current values of the fields the action changed; null when the resource is gone. */
  read(context: DatabaseContext, id: string): Fields | null;
  /** Put `before` back. Runs inside the undo transaction after `read` matched `after`. */
  write(context: DatabaseContext, id: string, before: Snapshot, after: Snapshot): void;
  /** Public pages to refresh afterwards. */
  paths(before: Snapshot, after: Snapshot): string[];
};

const time = (value: Date | null) => value?.getTime() ?? null;
const date = (value: unknown) => typeof value === "number" ? new Date(value) : null;
const redirectSchema = z.array(z.object({ fromSlug: z.string(), createdAt: z.number() }));
const articlePaths = (...snapshots: Snapshot[]) => ["/", "/archive", ...new Set(snapshots.flatMap(item => [item.fields.slug, item.extra?.slug]).filter((slug): slug is string => typeof slug === "string").map(slug => `/posts/${slug}`))];

function articleRow(context: DatabaseContext, id: string) {
  return context.db.select().from(articles).where(eq(articles.id, id)).get() ?? null;
}
/** The public fields a publish changes. */
export function publishFields(row: typeof articles.$inferSelect): Fields {
  return { slug: row.slug, publishedRevisionId: row.publishedRevisionId, firstPublishedAt: time(row.firstPublishedAt), publicUpdatedAt: time(row.publicUpdatedAt), publicContentHash: row.publicContentHash, pinned: row.pinned };
}

const handlers: Record<string, Handler> = {
  // Undoing a first publish returns the article to a draft that was never published; undoing an
  // update puts the previous public version back, with its update time. Redirects the publish added
  // are removed and the ones it removed come back.
  "article.publish": {
    read: (context, id) => { const row = articleRow(context, id); return row && !row.deletedAt ? publishFields(row) : null; },
    write(context, id, before, after) {
      const db = context.db, row = articleRow(context, id)!, slug = String(before.fields.slug);
      if (slug !== row.slug) {
        const taken = db.select({ id: articles.id }).from(articles).where(and(ne(articles.id, id), or(eq(articles.slug, slug), eq(articles.draftSlug, slug)))).get()
          ?? db.select({ id: redirects.articleId }).from(redirects).where(and(eq(redirects.fromSlug, slug), ne(redirects.articleId, id))).get();
        if (taken) throw conflict("原来的文章地址已被另一篇文章使用，不能撤销。", { code: "UNDO_STALE" });
      }
      for (const fromSlug of z.array(z.string()).parse(after.extra?.redirectsAdded ?? [])) db.delete(redirects).where(and(eq(redirects.fromSlug, fromSlug), eq(redirects.articleId, id))).run();
      for (const item of redirectSchema.parse(before.extra?.redirectsRemoved ?? [])) db.insert(redirects).values({ fromSlug: item.fromSlug, articleId: id, createdAt: new Date(item.createdAt) }).onConflictDoNothing().run();
      db.update(articles).set({
        slug, publishedRevisionId: before.fields.publishedRevisionId as string | null, firstPublishedAt: date(before.fields.firstPublishedAt),
        publicUpdatedAt: date(before.fields.publicUpdatedAt), publicContentHash: before.fields.publicContentHash as string | null, pinned: Boolean(before.fields.pinned),
        version: row.version + 1
      }).where(eq(articles.id, id)).run();
    },
    paths: articlePaths
  },
  "article.unpublish": {
    read: (context, id) => { const row = articleRow(context, id); return row && !row.deletedAt ? { publishedRevisionId: row.publishedRevisionId } : null; },
    write(context, id, before) {
      const row = articleRow(context, id)!;
      context.db.update(articles).set({ publishedRevisionId: before.fields.publishedRevisionId as string | null, version: row.version + 1 }).where(eq(articles.id, id)).run();
    },
    paths: articlePaths
  },
  "article.recycle": {
    read: (context, id) => { const row = articleRow(context, id); return row ? { deletedAt: time(row.deletedAt) } : null; },
    write(context, id, before) {
      const row = articleRow(context, id)!;
      context.db.update(articles).set({ deletedAt: date(before.fields.deletedAt), version: row.version + 1 }).where(eq(articles.id, id)).run();
    },
    paths: () => []
  },
  // An image back from the bin keeps its files and description; nothing referred to it when recycled.
  "media.recycle": {
    read: (context, id) => { const row = context.db.select({ state: media.state }).from(media).where(eq(media.id, id)).get(); return row ? { state: row.state } : null; },
    write(context, id, before) {
      const row = context.db.select({ version: media.version }).from(media).where(eq(media.id, id)).get()!;
      context.db.update(media).set({ state: before.fields.state as typeof media.$inferSelect.state, version: row.version + 1 }).where(eq(media.id, id)).run();
    },
    paths: () => []
  }
};
export type UndoKind = keyof typeof handlers;

const same = (current: Fields, expected: Fields) => Object.keys(expected).every(key => JSON.stringify(current[key] ?? null) === JSON.stringify(expected[key] ?? null));

/** Remember how to reverse an action. Call it inside the action's own transaction, after the change,
 *  so the action and its undo record commit together. Old records are cleared on the way. */
export function recordUndo(context: DatabaseContext, input: { actorId: string; kind: UndoKind; resourceId: string; before: Snapshot; after: Snapshot }, now = new Date()): UndoToken {
  if (!handlers[input.kind]) throw new AppError(500, "UNKNOWN_UNDO", "未知的撤销类型。");
  const id = randomUUID(), expiresAt = new Date(now.getTime() + UNDO_WINDOW_MS);
  context.db.delete(undoActions).where(lt(undoActions.expiresAt, now)).run();
  context.db.insert(undoActions).values({ id, actorId: input.actorId, kind: input.kind, resourceId: input.resourceId, before: JSON.stringify(input.before), after: JSON.stringify(input.after), createdAt: now, expiresAt }).run();
  return { id, expiresAt: expiresAt.toISOString() };
}

export type UndoResult = { kind: string; resourceId: string; paths: string[] };

export function undoService(context: DatabaseContext = getDatabase(), clock: () => Date = () => new Date()) {
  const db = context.db;
  /** Reverse the action. Refused when it has expired, or when the fields it changed have changed
   *  again since; a repeated request for an undo that already happened returns the same result. */
  function apply(id: string, actorId: string): UndoResult {
    z.uuid().parse(id);
    return db.transaction(() => {
      if (!db.select().from(adminOwner).where(eq(adminOwner.userId, actorId)).get()) throw new AppError(403, "FORBIDDEN", "没有博客管理权限。");
      const row = db.select().from(undoActions).where(eq(undoActions.id, id)).get();
      if (!row || row.actorId !== actorId) throw missing("这个撤销已经失效。");
      const handler = handlers[row.kind];
      if (!handler) throw new AppError(500, "UNKNOWN_UNDO", "未知的撤销类型。");
      const before = JSON.parse(row.before) as Snapshot, after = JSON.parse(row.after) as Snapshot;
      const current = handler.read(context, row.resourceId);
      const result = { kind: row.kind, resourceId: row.resourceId, paths: handler.paths(before, after) };
      if (row.usedAt) {
        if (current && same(current, before.fields)) return result;
        throw conflict("已经撤销过了。", { code: "UNDO_USED" });
      }
      if (row.expiresAt.getTime() < clock().getTime()) throw conflict("撤销的时间已经过了。", { code: "UNDO_EXPIRED" });
      if (!current || !same(current, after.fields)) throw conflict("之后又有修改，不能撤销。", { code: "UNDO_STALE" });
      handler.write(context, row.resourceId, before, after);
      const now = clock();
      db.update(undoActions).set({ usedAt: now }).where(eq(undoActions.id, id)).run();
      db.insert(auditLog).values({ id: randomUUID(), actorId, action: `${row.kind}-undo`, resourceId: row.resourceId, details: JSON.stringify({ undoId: id }), createdAt: now }).run();
      return result;
    }, { behavior: "immediate" });
  }
  return { apply };
}
