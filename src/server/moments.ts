import { randomUUID } from "node:crypto";
import { and, asc, count, desc, eq, exists, gt, gte, isNull, lt, or } from "drizzle-orm";
import { z } from "zod";
import { createMomentSchema, updateMomentSchema, type AdminMomentPage, type MomentData, type MomentFilter, type MomentImage, type MomentPage, type MomentSummary, type PublicMoment } from "@/lib/management";
import { galleryColumns, imagesMarkdown, mediaUsesSchema, type MediaUse } from "@/lib/media";
import { localDay } from "@/lib/date-format";
import type { WithUndo } from "@/lib/undo";
import { draftValues } from "@/lib/content";
import { getDatabase, type DatabaseContext } from "./db";
import { adminOwner, auditLog, media, momentMedia, moments } from "./db/schema";
import { AppError, conflict, missing } from "./errors";
import { assertMediaReady, imageRecordMap } from "./media";
import { recordUndo } from "./undo";
import { articleService } from "./articles";

/* Moments: one text and up to nine images, public or only for the owner, at a time on the
   timeline. Posting, editing, changing visibility or time, and moving to the recycle bin all happen
   at once and can be undone. Readers see public moments that are not in the recycle bin. */

type Row = typeof moments.$inferSelect;
const cursorSchema = z.tuple([z.number().int().nonnegative().max(8640000000000000), z.uuid()]);
export function parseMomentCursor(value: string) {
  try {
    if (!/^[A-Za-z0-9_-]{1,200}$/.test(value)) throw new Error("cursor");
    const [time, id] = cursorSchema.parse(JSON.parse(Buffer.from(value, "base64url").toString("utf8")));
    return { time: new Date(time), id };
  } catch { throw new AppError(400, "INVALID_CURSOR", "小记游标无效，请从第一页重新加载。"); }
}
const cursorFor = (row: { postedAt: Date; id: string }) => Buffer.from(JSON.stringify([row.postedAt.getTime(), row.id])).toString("base64url");
/** Older than the cursor, in timeline order (time, then id, both descending). */
const olderThan = (cursor: { time: Date; id: string }) => or(lt(moments.postedAt, cursor.time), and(eq(moments.postedAt, cursor.time), lt(moments.id, cursor.id)));
/** Readers see these. */
export const momentIsPublic = () => and(eq(moments.visibility, "public"), isNull(moments.deletedAt));

export function readMomentImages(context: DatabaseContext, momentId: string): MediaUse[] {
  return context.db.select({ mediaId: momentMedia.mediaId, alt: momentMedia.alt, caption: momentMedia.caption, source: momentMedia.source })
    .from(momentMedia).where(eq(momentMedia.momentId, momentId)).orderBy(asc(momentMedia.position)).all();
}
function writeMomentImages(context: DatabaseContext, momentId: string, input: MediaUse[]) {
  const items = mediaUsesSchema.parse(input);
  assertMediaReady(context, items.map(item => item.mediaId));
  context.db.delete(momentMedia).where(eq(momentMedia.momentId, momentId)).run();
  if (items.length) context.db.insert(momentMedia).values(items.map((item, position) => ({ ...item, momentId, position }))).run();
}
/** The images with their sizes and stored widths, for showing them. */
function sizedMomentImages(context: DatabaseContext, uses: MediaUse[]): MomentImage[] {
  const records = imageRecordMap(context, uses.map(item => item.mediaId));
  return uses.map(item => {
    const record = records.get(item.mediaId);
    const dimensions = record ?? context.db.select({ width: media.width, height: media.height }).from(media).where(eq(media.id, item.mediaId)).get();
    if (!dimensions) throw new AppError(500, "MISSING_PUBLIC_MEDIA", "公开媒体记录异常。");
    return { ...item, width: dimensions.width, height: dimensions.height, widths: record?.variants.filter(size => size.key !== "thumb").map(size => size.width) ?? [] };
  });
}
const sameImages = (a: MediaUse[], b: MediaUse[]) => JSON.stringify(a.map(item => [item.mediaId, item.alt, item.caption, item.source])) === JSON.stringify(b.map(item => [item.mediaId, item.alt, item.caption, item.source]));

/** The fields an undo compares and puts back. */
function momentFields(context: DatabaseContext, row: Row) {
  return { text: row.text, images: readMomentImages(context, row.id), visibility: row.visibility, postedAt: row.postedAt.getTime(), deletedAt: row.deletedAt?.getTime() ?? null };
}

/** A moment's text and images as the body of an article: a paragraph per line, Markdown marks at the
 *  start of a line escaped so the text reads the same, then the images (a gallery for several). */
export function momentMarkdown(text: string, images: MediaUse[]) {
  const escapeLine = (line: string) => line
    .replace(/^(\s*)(={2,}|-{3,}|\*{3,}|_{3,})\s*$/, (_all, space: string, mark: string) => `${space}\\${mark}`)
    .replace(/^(\s*)([#>+\-*]|\d+[.)]|`{3,}|~{3,}|\$\$|:{2,})/, (_all, space: string, mark: string) => `${space}\\${mark}`);
  const paragraphs = text.replace(/\r\n?/g, "\n").split("\n").map(line => line.trimEnd()).filter(line => line.trim()).map(escapeLine);
  const pictures = images.length ? imagesMarkdown(images, images.length > 1 ? "gallery" : "normal", galleryColumns(images.length)) : "";
  return [paragraphs.join("\n\n"), pictures].filter(Boolean).join("\n\n");
}

export function momentService(context: DatabaseContext = getDatabase()) {
  const db = context.db;
  function owner(actorId: string) {
    if (!db.select().from(adminOwner).where(eq(adminOwner.userId, actorId)).get()) throw new AppError(403, "FORBIDDEN", "没有小记管理权限。");
  }
  function read(id: string) {
    const row = db.select().from(moments).where(eq(moments.id, id)).get();
    if (!row) throw missing("没有找到这条小记。");
    return row;
  }
  function output(row: Row): MomentData {
    return { id: row.id, text: row.text, images: sizedMomentImages(context, readMomentImages(context, row.id)), visibility: row.visibility, postedAt: row.postedAt.toISOString(), updatedAt: row.updatedAt.toISOString(), version: row.version, deletedAt: row.deletedAt?.toISOString() ?? null };
  }
  function log(actorId: string, action: string, id: string, details: Record<string, unknown> = {}) {
    db.insert(auditLog).values({ id: randomUUID(), actorId, action, resourceId: id, details: JSON.stringify(details), createdAt: new Date() }).run();
  }
  function checkVersion(row: Row, expected: number) {
    if (row.version !== expected) throw conflict("这条小记在另一个窗口改过了。你的文字还在输入框里，请重新加载后再改。", { currentVersion: row.version });
  }
  function notEmpty(text: string, images: MediaUse[]) {
    if (!text.trim() && !images.length) throw new AppError(400, "EMPTY_MOMENT", "写点文字或放一张图片再发出。");
  }

  /** Post a moment, now. A repeated request with the same id and content returns the same moment
   *  (without a second undo). Undoing it moves it to the recycle bin, so nothing typed is lost. */
  function create(input: z.input<typeof createMomentSchema>, actorId: string): WithUndo<MomentData> {
    const { id, text, images, visibility } = createMomentSchema.parse(input);
    notEmpty(text, images);
    const undo = db.transaction(() => {
      owner(actorId);
      const existing = db.select().from(moments).where(eq(moments.id, id)).get();
      if (existing) {
        if (existing.text !== text || !sameImages(readMomentImages(context, id), images)) throw conflict("这条小记已经发出过，请重新加载。");
        return undefined;
      }
      // An old create request must not resurrect a permanently deleted moment.
      if (db.select({ id: auditLog.id }).from(auditLog).where(and(eq(auditLog.resourceId, id), eq(auditLog.action, "moment.purge"))).get()) throw conflict("这条小记已彻底删除，请新建小记。");
      const now = new Date();
      db.insert(moments).values({ id, text, visibility, postedAt: now, version: 1, createdAt: now, updatedAt: now }).run();
      writeMomentImages(context, id, images);
      log(actorId, "moment.create", id, { visibility });
      return recordUndo(context, { actorId, kind: "moment.create", resourceId: id, before: { fields: { deletedAt: now.getTime() } }, after: { fields: { deletedAt: null } } });
    }, { behavior: "immediate" });
    return { ...output(read(id)), ...(undo && { undo }) };
  }

  /** Change any of text, images, visibility and time. Only what differs is written; the undo puts
   *  exactly those fields back. */
  function update(id: string, input: z.input<typeof updateMomentSchema>, actorId: string): WithUndo<MomentData> {
    const patch = updateMomentSchema.parse(input);
    if (patch.postedAt && new Date(patch.postedAt).getTime() > Date.now() + 60_000) throw new AppError(400, "FUTURE_MOMENT", "小记的时间不能晚于现在。");
    const undo = db.transaction(() => {
      owner(actorId);
      const row = read(id);
      if (row.deletedAt) throw new AppError(409, "MOMENT_RECYCLED", "这条小记在回收站里，请先恢复。");
      checkVersion(row, patch.expectedVersion);
      const current = momentFields(context, row);
      const next = {
        text: patch.text ?? current.text, images: patch.images ?? current.images,
        visibility: patch.visibility ?? current.visibility, postedAt: patch.postedAt ? new Date(patch.postedAt).getTime() : current.postedAt
      };
      notEmpty(next.text, next.images);
      const changed = (["text", "images", "visibility", "postedAt"] as const).filter(key => key === "images" ? !sameImages(current.images, next.images) : current[key] !== next[key]);
      if (!changed.length) return undefined;
      if (changed.includes("images")) writeMomentImages(context, id, next.images);
      db.update(moments).set({ text: next.text, visibility: next.visibility, postedAt: new Date(next.postedAt), version: row.version + 1, updatedAt: new Date() }).where(eq(moments.id, id)).run();
      log(actorId, changed.length === 1 && changed[0] === "visibility" ? `moment.${next.visibility}` : "moment.update", id, { fields: changed });
      const pick = (source: Record<string, unknown>) => Object.fromEntries(changed.map(key => [key, source[key]]));
      return recordUndo(context, { actorId, kind: "moment.update", resourceId: id, before: { fields: pick(current) }, after: { fields: pick(next) } });
    }, { behavior: "immediate" });
    return { ...output(read(id)), ...(undo && { undo }) };
  }

  /** Move to the recycle bin. */
  function remove(id: string, expectedVersion: number, actorId: string): WithUndo<MomentData> {
    const undo = db.transaction(() => {
      owner(actorId);
      const row = read(id);
      if (row.deletedAt) return undefined;
      checkVersion(row, expectedVersion);
      const deletedAt = new Date();
      db.update(moments).set({ deletedAt, version: row.version + 1 }).where(eq(moments.id, id)).run();
      log(actorId, "moment.recycle", id);
      return recordUndo(context, { actorId, kind: "moment.recycle", resourceId: id, before: { fields: { deletedAt: null } }, after: { fields: { deletedAt: deletedAt.getTime() } } });
    }, { behavior: "immediate" });
    return { ...output(read(id)), ...(undo && { undo }) };
  }

  /** Back from the recycle bin, at its old place on the timeline. */
  function restore(id: string, expectedVersion: number, actorId: string): MomentData {
    db.transaction(() => {
      owner(actorId);
      const row = read(id);
      if (!row.deletedAt) return;
      checkVersion(row, expectedVersion);
      db.update(moments).set({ deletedAt: null, version: row.version + 1 }).where(eq(moments.id, id)).run();
      log(actorId, "moment.recover", id);
    }, { behavior: "immediate" });
    return output(read(id));
  }

  /** A new article draft from this moment's text and images. The moment stays as it is. */
  function toArticle(id: string, actorId: string) {
    owner(actorId);
    const row = read(id);
    if (row.deletedAt) throw new AppError(409, "MOMENT_RECYCLED", "这条小记在回收站里，请先恢复。");
    const articles = articleService(context);
    const created = articles.createArticle(actorId);
    const saved = articles.saveDraft(created.id, { ...draftValues(created.draft), markdown: momentMarkdown(row.text, readMomentImages(context, id)) }, created.version, actorId);
    log(actorId, "moment.to-article", id, { articleId: saved.id });
    return saved;
  }

  /** The admin timeline: everything not in the recycle bin, newest first. `through` (a moment's id)
   *  makes the first page reach at least that far, for links that point at one. `filter` narrows it to
   *  private moments or to moments with pictures, still newest first. */
  function listAdmin({ cursor = "", limit = 30, through, filter = "all" }: { cursor?: string; limit?: number; through?: string; filter?: MomentFilter } = {}): AdminMomentPage {
    let size = Math.min(100, Math.max(1, Math.trunc(limit)));
    if (through && !cursor && filter === "all" && z.uuid().safeParse(through).success) {
      const target = db.select().from(moments).where(and(eq(moments.id, through), isNull(moments.deletedAt))).get();
      if (target) {
        const newer = db.select({ n: count() }).from(moments).where(and(isNull(moments.deletedAt), or(gt(moments.postedAt, target.postedAt), and(eq(moments.postedAt, target.postedAt), gt(moments.id, target.id))))).get()?.n ?? 0;
        size = Math.min(1000, Math.max(size, newer + 10));
      }
    }
    const after = cursor ? parseMomentCursor(cursor) : null;
    const rows = db.select().from(moments).where(and(isNull(moments.deletedAt), narrowedBy(filter), after ? olderThan(after) : undefined))
      .orderBy(desc(moments.postedAt), desc(moments.id)).limit(size + 1).all();
    const page = rows.slice(0, size);
    return { items: page.map(output), nextCursor: rows.length > size && page.length ? cursorFor(page.at(-1)!) : null };
  }

  /** What a filter keeps. A picture is any row in moment_media, whatever state the image is in. */
  function narrowedBy(filter: MomentFilter) {
    if (filter === "private") return eq(moments.visibility, "private");
    if (filter === "images") return exists(db.select({ id: momentMedia.momentId }).from(momentMedia).where(eq(momentMedia.momentId, moments.id)));
    return undefined;
  }

  /** Counts for the moments page: all moments outside the recycle bin, by visibility and for the
   *  current month in the site's time zone, plus how many the filter matches. */
  function summary({ filter = "all" }: { filter?: MomentFilter } = {}): MomentSummary {
    const alive = isNull(moments.deletedAt);
    const tally = (where: ReturnType<typeof and>) => db.select({ n: count() }).from(moments).where(where).get()?.n ?? 0;
    const monthStart = new Date(`${localDay(new Date()).slice(0, 7)}-01T00:00:00+08:00`);
    return {
      total: tally(alive),
      public: tally(and(alive, eq(moments.visibility, "public"))),
      private: tally(and(alive, eq(moments.visibility, "private"))),
      month: tally(and(alive, gte(moments.postedAt, monthStart))),
      matched: tally(and(alive, narrowedBy(filter)))
    };
  }

  function listPublic(cursor = "", requestedLimit = 6): MomentPage {
    const limit = Math.min(20, Math.max(1, Math.trunc(requestedLimit)));
    const after = cursor ? parseMomentCursor(cursor) : null;
    const found = db.select().from(moments).where(and(momentIsPublic(), after ? olderThan(after) : undefined))
      .orderBy(desc(moments.postedAt), desc(moments.id)).limit(limit + 1).all();
    const hasMore = found.length > limit;
    const page = found.slice(0, limit);
    return { items: page.map(publicOutput), hasMore, nextCursor: hasMore && page.length ? cursorFor(page.at(-1)!) : null };
  }
  function publicOutput(row: Row): PublicMoment {
    if (row.visibility !== "public" || row.deletedAt) throw missing("小记不存在或未公开。");
    return { id: row.id, text: row.text, publishedAt: row.postedAt.toISOString(), images: sizedMomentImages(context, readMomentImages(context, row.id)) };
  }
  function getPublic(id: string) {
    if (!z.uuid().safeParse(id).success) throw missing("小记不存在或未公开。");
    const row = db.select().from(moments).where(eq(moments.id, id)).get();
    if (!row) throw missing("小记不存在或未公开。");
    return publicOutput(row);
  }
  return { create, update, remove, restore, toArticle, listAdmin, summary, listPublic, getPublic, get: (id: string) => output(read(id)) };
}
