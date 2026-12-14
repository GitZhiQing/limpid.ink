import { randomUUID } from "node:crypto";
import { lstatSync, readdirSync, rmdirSync, unlinkSync } from "node:fs";
import path from "node:path";
import { and, eq, inArray, like } from "drizzle-orm";
import { z } from "zod";
import { PURGE_BATCH_SIZE, type PurgeResult } from "@/lib/overview";
import { getDatabase, type DatabaseContext } from "./db";
import { adminOwner, articles, articleRevisions, auditLog, media, mediaRepairs, momentMedia, moments, redirects, revisionMedia, undoActions } from "./db/schema";
import { AppError, conflict } from "./errors";
import { mediaReferences, safeMediaPath, uploadsRoot, withMediaSnapshot } from "./media";

const request = z.strictObject({
  confirm: z.literal(true),
  items: z.array(z.strictObject({ kind: z.enum(["article", "moment", "media"]), id: z.uuid(), expectedVersion: z.number().int().positive() }))
    .min(1).max(PURGE_BATCH_SIZE).refine(items => new Set(items.map(item => `${item.kind}:${item.id}`)).size === items.length)
});
const stale = () => conflict("回收站内容已变化，请刷新后重新选择。");

// Only names produced by the uploader and its registered repair generations are eligible.
// Never recursively remove a directory or follow a link, even for a failed upload.
function planFiles(context: DatabaseContext, row: typeof media.$inferSelect) {
  const { id } = row;
  const root = uploadsRoot(context);
  const folder = path.join(root, id);
  const files: string[] = [], dirs: string[] = [];
  const unsafe = () => conflict(`“${row.originalName}”的存储目录包含异常文件，请检查后再清理。`);
  const repairs = context.db.select({ id: mediaRepairs.id }).from(mediaRepairs).where(eq(mediaRepairs.mediaId, id)).all();
  const generations = new Set(repairs.map(repair => `g-${repair.id}`));
  const extension = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }[row.mime];
  if (!extension || !row.originalPath.startsWith(`${id}/`)) throw unsafe();
  const allowed = new Set([`original.${extension}`, "thumb.webp", ...[480, 960, 1600].map(n => `w${Math.min(n, row.width)}.webp`)]);
  function collect(dir: string, relative: string) {
    const info = lstatSync(dir, { throwIfNoEntry: false });
    if (!info) return; // Missing files and an interrupted purge are both retryable.
    if (!info.isDirectory() || info.isSymbolicLink()) throw unsafe();
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) throw unsafe();
      if (relative === id && entry.isDirectory() && generations.has(entry.name)) {
        collect(path.join(dir, entry.name), `${id}/${entry.name}`);
      } else if (entry.isFile() && allowed.has(entry.name)) {
        files.push(safeMediaPath(context, `${relative}/${entry.name}`));
      } else throw unsafe();
    }
    dirs.push(dir);
  }
  try {
    const base = lstatSync(root, { throwIfNoEntry: false });
    if (base && (!base.isDirectory() || base.isSymbolicLink())) throw unsafe();
    collect(folder, id);
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(503, "MEDIA_READ_FAILED", "无法检查图片目录，本批未删除。请检查存储权限。");
  }
  return { id, files, dirs };
}

/** Only an explicit, versioned list is accepted, even for "empty trash". A bad item
 *  aborts the batch before any file is touched. A committed purge cannot be undone. */
export async function purgeTrash(input: unknown, actor: string, context: DatabaseContext = getDatabase()): Promise<PurgeResult> {
  const { items } = request.parse(input);
  const { db } = context;
  if (!db.select().from(adminOwner).where(eq(adminOwner.userId, actor)).get()) throw new AppError(403, "FORBIDDEN", "没有博客管理权限。");
  function log(action: string, resourceId: string) {
    db.insert(auditLog).values({ id: randomUUID(), actorId: actor, action, resourceId, createdAt: new Date() }).run();
  }
  async function run() {
    const plans = db.transaction(() => {
      const plans: ReturnType<typeof planFiles>[] = [];
      // Check media references before releasing any article or moment references.
      for (const { kind, id, expectedVersion } of items) {
        if (kind !== "media") continue;
        const row = db.select().from(media).where(eq(media.id, id)).get();
        if (!row || row.version !== expectedVersion || (row.state !== "recycled" && row.state !== "purging")) throw stale();
        if (mediaReferences(context, id).length) throw conflict(`“${row.originalName}”仍被引用，不能彻底删除。`);
        plans.push(planFiles(context, row));
      }
      for (const { kind, id, expectedVersion } of items) {
        if (kind === "article") {
          const row = db.select().from(articles).where(eq(articles.id, id)).get();
          if (!row?.deletedAt || row.publishedRevisionId || row.version !== expectedVersion) throw stale();
          db.delete(redirects).where(eq(redirects.articleId, id)).run();
          db.update(articles).set({ draftRevisionId: null }).where(eq(articles.id, id)).run();
          const revisions = db.select({ id: articleRevisions.id }).from(articleRevisions).where(eq(articleRevisions.articleId, id));
          db.delete(revisionMedia).where(inArray(revisionMedia.revisionId, revisions)).run();
          // revision_tags cascades on deletion. Media, categories and tags are independent.
          db.delete(articleRevisions).where(eq(articleRevisions.articleId, id)).run();
          db.delete(articles).where(eq(articles.id, id)).run();
        } else if (kind === "moment") {
          const row = db.select().from(moments).where(eq(moments.id, id)).get();
          if (!row?.deletedAt || row.version !== expectedVersion) throw stale();
          db.delete(momentMedia).where(eq(momentMedia.momentId, id)).run();
          db.delete(moments).where(eq(moments.id, id)).run();
        } else {
          // Persist intent first. Even after a crash, a partial file set is never restorable.
          db.update(media).set({ state: "purging", version: expectedVersion + 1 }).where(eq(media.id, id)).run();
        }
        db.delete(undoActions).where(and(eq(undoActions.resourceId, id), like(undoActions.kind, `${kind}.%`))).run();
        log(kind === "media" ? "media.purge-start" : `${kind}.purge`, id);
      }
      return plans;
    }, { behavior: "immediate" });

    let pending = 0;
    for (const { id, files, dirs } of plans) {
      try {
        for (const file of files) unlinkSync(file);
        for (const dir of dirs) rmdirSync(dir);
        db.transaction(() => {
          db.delete(mediaRepairs).where(eq(mediaRepairs.mediaId, id)).run();
          if (!db.delete(media).where(and(eq(media.id, id), eq(media.state, "purging"))).run().changes) throw stale();
          log("media.purge", id);
        }, { behavior: "immediate" });
      } catch {
        // Keep the row visible for an explicit retry. Its bytes still count against quota.
        pending++;
      }
    }
    return { deleted: items.length - pending, pending };
  }
  return items.some(item => item.kind === "media") ? withMediaSnapshot(context, run) : run();
}
