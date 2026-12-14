import { randomUUID } from "node:crypto";
import { and, eq, lt, ne, or } from "drizzle-orm";
import { z } from "zod";
import { getDatabase, type DatabaseContext } from "./db";
import { adminOwner, articles, auditLog, categories, media, momentMedia, moments, redirects, tags, undoActions } from "./db/schema";
import { mediaUsesSchema } from "@/lib/media";
import { AppError, conflict, missing } from "./errors";
import type { UndoToken } from "@/lib/undo";

/** How long the server accepts an undo. The page offers it for 8 seconds; the rest is slack for a slow
 *  network or a tab that was in the background. */
export const UNDO_WINDOW_MS = 60_000;

type Fields = Record<string, unknown>;
type Snapshot = { fields: Fields; extra?: Record<string, unknown> };
type Handler = {
  /** The current values of the fields the action changed; null when the resource is gone. Actions
   *  touching several rows read the ones named in their snapshots. */
  read(context: DatabaseContext, id: string, after?: Snapshot, before?: Snapshot): Fields | null;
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

/* Categories and tags. The public archive shows names, addresses and (after a merge) redirects, so
   every one of these refreshes it. */
const taxonomyPaths = () => ["/archive", "/"];
function termHandlers(kind: "category" | "tag"): Record<string, Handler> {
  const table = kind === "category" ? categories : tags;
  const one = (context: DatabaseContext, id: string) => context.db.select().from(table).where(eq(table.id, id)).get() ?? null;
  const handlers: Record<string, Handler> = {
    [`${kind}.change`]: {
      read: (context, id) => { const row = one(context, id); return row ? { name: row.name, slug: row.slug } : null; },
      write(context, id, before) {
        const row = one(context, id)!, slug = String(before.fields.slug);
        if (slug !== row.slug && context.db.select({ id: table.id }).from(table).where(and(eq(table.slug, slug), ne(table.id, id))).get()) throw conflict("原来的网址名已被别的项目使用，不能撤销。", { code: "UNDO_STALE" });
        context.db.update(table).set({ name: String(before.fields.name), slug, version: row.version + 1 }).where(eq(table.id, id)).run();
      },
      paths: taxonomyPaths
    },
    // A merge records, for each item it moved, where that item pointed before.
    [`${kind}.merge`]: {
      read(context, _id, after?: Snapshot) {
        const merged = (after?.fields.merged ?? {}) as Record<string, string | null>;
        const current: Record<string, string | null> = {};
        for (const id of Object.keys(merged)) { const row = one(context, id); if (!row) return null; current[id] = row.mergedInto; }
        return { merged: current };
      },
      write(context, _id, before) {
        for (const [id, target] of Object.entries(before.fields.merged as Record<string, string | null>)) context.db.update(table).set({ mergedInto: target }).where(eq(table.id, id)).run();
      },
      paths: taxonomyPaths
    },
    [`${kind}.delete`]: {
      read(context, _id, _after?: Snapshot, before?: Snapshot) {
        const rows = (before?.fields.rows ?? []) as { id: string }[];
        return rows.some(row => one(context, row.id)) ? { rows: ["present"] } : { rows: [] };
      },
      write(context, _id, before) {
        for (const row of before.fields.rows as (typeof categories.$inferSelect)[]) {
          if (context.db.select({ id: table.id }).from(table).where(eq(table.slug, row.slug)).get()) throw conflict("网址名已被新建的项目使用，不能撤销删除。", { code: "UNDO_STALE" });
          // A category keeps its old place unless another one has taken it since.
          const value = { ...row } as Record<string, unknown>;
          if (kind === "category" && context.db.select({ id: categories.id }).from(categories).where(eq(categories.position, Number(value.position))).get()) value.position = (context.db.select({ position: categories.position }).from(categories).all().reduce((max, item) => Math.max(max, item.position), -1)) + 1;
          context.db.insert(table).values(value as never).run();
        }
      },
      paths: taxonomyPaths
    }
  };
  return handlers;
}

const handlers: Record<string, Handler> = {
  "category.order": {
    read(context) {
      const positions: Record<string, number> = {};
      for (const row of context.db.select({ id: categories.id, position: categories.position }).from(categories).all()) positions[row.id] = row.position;
      return { positions };
    },
    write(context, _id, before) {
      for (const [id, position] of Object.entries(before.fields.positions as Record<string, number>)) context.db.update(categories).set({ position }).where(eq(categories.id, id)).run();
    },
    paths: taxonomyPaths
  },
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
  // The draft points back at the revision it was before the restore; the restored copy stays in history.
  "article.restore": {
    read: (context, id) => { const row = articleRow(context, id); return row && !row.deletedAt ? { draftRevisionId: row.draftRevisionId } : null; },
    write(context, id, before) {
      const row = articleRow(context, id)!;
      const draftSlug = String(before.extra?.draftSlug ?? row.draftSlug);
      if (draftSlug !== row.draftSlug && context.db.select({ id: articles.id }).from(articles).where(and(ne(articles.id, id), or(eq(articles.slug, draftSlug), eq(articles.draftSlug, draftSlug)))).get()) throw conflict("原来的草稿地址已被另一篇文章使用，不能撤销。", { code: "UNDO_STALE" });
      context.db.update(articles).set({ draftRevisionId: before.fields.draftRevisionId as string, draftSlug, slugMode: (before.extra?.slugMode === "auto" ? "auto" : "manual"), version: row.version + 1 }).where(eq(articles.id, id)).run();
    },
    paths: () => []
  },
  "article.recycle": {
    read: (context, id) => { const row = articleRow(context, id); return row ? { deletedAt: time(row.deletedAt) } : null; },
    write(context, id, before) {
      const row = articleRow(context, id)!;
      context.db.update(articles).set({ deletedAt: date(before.fields.deletedAt), version: row.version + 1 }).where(eq(articles.id, id)).run();
    },
    paths: () => []
  },
  // A selection is one undo. If even one image was restored, changed or purged,
  // refuse the entire undo instead of overwriting newer edits on other devices.
  "media.recycle-many": {
    read(context, _id, after) {
      const versions = after?.extra?.versions as Record<string, number>;
      const states: Record<string, string> = {};
      for (const [id, version] of Object.entries(versions)) {
        const row = context.db.select({ state: media.state, version: media.version }).from(media).where(eq(media.id, id)).get();
        if (!row || (row.state === "recycled" && row.version !== version)) return null;
        states[id] = row.state;
      }
      return { states };
    },
    write(context, _id, before, after) {
      const versions = after.extra?.versions as Record<string, number>;
      for (const [id, state] of Object.entries(before.fields.states as Record<string, typeof media.$inferSelect.state>)) {
        context.db.update(media).set({ state, version: versions[id] + 1 }).where(eq(media.id, id)).run();
      }
    },
    paths: () => []
  },
  // An image back from the bin keeps its files and description; nothing referred to it when recycled.
  "media.recycle": {
    read(context, id, after) {
      const row = context.db.select({ state: media.state, version: media.version }).from(media).where(eq(media.id, id)).get();
      if (!row || (row.state === "recycled" && after?.extra?.version !== undefined && row.version !== after.extra.version)) return null;
      return { state: row.state };
    },
    write(context, id, before) {
      const row = context.db.select({ version: media.version }).from(media).where(eq(media.id, id)).get()!;
      context.db.update(media).set({ state: before.fields.state as typeof media.$inferSelect.state, version: row.version + 1 }).where(eq(media.id, id)).run();
    },
    paths: () => []
  }
};
for (const kind of ["category", "tag"] as const) Object.assign(handlers, termHandlers(kind));

/* Moments. Their fields are read here rather than through the moment service, which imports this
   module. Public pages are rendered on each request; the timeline is refreshed for good measure. */
const momentPaths = () => ["/moments"];
function momentRow(context: DatabaseContext, id: string) { return context.db.select().from(moments).where(eq(moments.id, id)).get() ?? null; }
function momentImages(context: DatabaseContext, id: string) {
  return context.db.select({ mediaId: momentMedia.mediaId, alt: momentMedia.alt, caption: momentMedia.caption, source: momentMedia.source }).from(momentMedia).where(eq(momentMedia.momentId, id)).orderBy(momentMedia.position).all();
}
const momentDeleted: Handler = {
  read: (context, id) => { const row = momentRow(context, id); return row ? { deletedAt: time(row.deletedAt) } : null; },
  write(context, id, before) {
    const row = momentRow(context, id)!;
    context.db.update(moments).set({ deletedAt: date(before.fields.deletedAt), version: row.version + 1 }).where(eq(moments.id, id)).run();
  },
  paths: momentPaths
};
Object.assign(handlers, {
  // Undoing a post moves the new moment to the recycle bin: what was typed is never thrown away.
  "moment.create": momentDeleted,
  "moment.recycle": momentDeleted,
  // Text, images, visibility and time: only the ones the change touched are compared and put back.
  "moment.update": {
    read(context, id, after) {
      const row = momentRow(context, id);
      if (!row || row.deletedAt) return null;
      const all: Fields = { text: row.text, images: momentImages(context, id), visibility: row.visibility, postedAt: time(row.postedAt) };
      return Object.fromEntries(Object.keys(after?.fields ?? {}).map(key => [key, all[key]]));
    },
    write(context, id, before) {
      const row = momentRow(context, id)!, fields = before.fields;
      if ("images" in fields) {
        const images = mediaUsesSchema.parse(fields.images);
        const ready = images.length ? context.db.select({ id: media.id, state: media.state }).from(media).all().filter(item => images.some(image => image.mediaId === item.id)) : [];
        if (ready.length !== new Set(images.map(image => image.mediaId)).size || ready.some(item => item.state !== "ready")) throw conflict("原来的图片已不可用，不能撤销。", { code: "UNDO_STALE" });
        context.db.delete(momentMedia).where(eq(momentMedia.momentId, id)).run();
        if (images.length) context.db.insert(momentMedia).values(images.map((image, position) => ({ ...image, momentId: id, position }))).run();
      }
      context.db.update(moments).set({
        ...("text" in fields && { text: String(fields.text) }),
        ...("visibility" in fields && { visibility: fields.visibility === "private" ? "private" as const : "public" as const }),
        ...("postedAt" in fields && { postedAt: date(fields.postedAt) ?? row.postedAt }),
        version: row.version + 1, updatedAt: new Date()
      }).where(eq(moments.id, id)).run();
    },
    paths: momentPaths
  }
} satisfies Record<string, Handler>);
export type UndoKind = keyof typeof handlers;

// Values compare as JSON with object keys sorted, so the order fields were read in does not matter.
const canonical = (value: unknown): unknown => value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)])) : Array.isArray(value) ? value.map(canonical) : value;
const same = (current: Fields, expected: Fields) => Object.keys(expected).every(key => JSON.stringify(canonical(current[key] ?? null)) === JSON.stringify(canonical(expected[key] ?? null)));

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
      const current = handler.read(context, row.resourceId, after, before);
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
