import { randomUUID } from "node:crypto";
import { and, desc, eq, isNotNull, lt, or } from "drizzle-orm";
import { z } from "zod";
import { momentTextSchema, type MomentData, type MomentPage, type PublicMoment } from "@/lib/management";
import { getDatabase } from "./db";
import { adminOwner, auditLog, moments, media } from "./db/schema";
import { AppError, conflict, missing } from "./errors";
import { mediaUsesSchema, type MediaUse } from "@/lib/media";
import { assertMediaReady, readMomentMedia, setMomentMedia, imageRecordMap } from "./media";

const cursorSchema = z.tuple([z.number().int().nonnegative().max(8640000000000000), z.uuid()]);
export function parseMomentCursor(value: string) {
  try {
    if (!/^[A-Za-z0-9_-]{1,200}$/.test(value)) throw new Error("cursor");
    const [time, id] = cursorSchema.parse(JSON.parse(Buffer.from(value, "base64url").toString("utf8")));
    return { time: new Date(time), id };
  } catch { throw new AppError(400, "INVALID_CURSOR", "小记游标无效，请从第一页重新加载。"); }
}

export function momentService(context = getDatabase()) {
  const db = context.db;
  function owner(actorId: string) {
    if (!db.select().from(adminOwner).where(eq(adminOwner.userId, actorId)).get()) throw new AppError(403, "FORBIDDEN", "没有小记管理权限。");
  }
  function read(id: string) {
    const row = db.select().from(moments).where(eq(moments.id, id)).get();
    if (!row) throw missing("没有找到这条小记。");
    return row;
  }
  function output(row: typeof moments.$inferSelect): MomentData {
    const live = row.publicText !== null && row.publishedAt !== null;
    const images = readMomentMedia(context, row.id, "draft");
    const unchanged = row.text === row.publicText && JSON.stringify(images) === JSON.stringify(readMomentMedia(context, row.id, "public"));
    return { id: row.id, text: row.text, images, publicText: row.publicText, publishedAt: row.publishedAt?.toISOString() ?? null, savedAt: row.updatedAt.toISOString(), version: row.version,
      status: live ? unchanged ? "published" : "changed" : row.everPublished ? "withdrawn" : "draft" };
  }
  function log(actorId: string, action: string, id: string) {
    db.insert(auditLog).values({ id: randomUUID(), actorId, action, resourceId: id, createdAt: new Date() }).run();
  }
  function version(row: typeof moments.$inferSelect, expected: number) {
    if (row.version !== expected) throw conflict("小记已在另一个窗口更新。本地文字已保留，请重新加载后核对。", { currentVersion: row.version });
  }
  function create(id: string, text: string, actorId: string, input: MediaUse[] = []) {
    z.uuid().parse(id); const checked = momentTextSchema.parse(text), images = mediaUsesSchema.parse(input);
    db.transaction(() => {
      owner(actorId);
      const existing = db.select().from(moments).where(eq(moments.id, id)).get();
      if (existing) {
        if (existing.text !== checked || JSON.stringify(readMomentMedia(context, id, "draft")) !== JSON.stringify(images) || existing.everPublished) throw conflict("小记创建请求已处理，请重新加载列表。");
        return;
      }
      const now = new Date();
      db.insert(moments).values({ id, text: checked, version: 1, createdAt: now, updatedAt: now }).run();
      setMomentMedia(context, id, "draft", images);
      log(actorId, "moment.create", id);
    }, { behavior: "immediate" });
    return output(read(id));
  }
  function save(id: string, text: string, expectedVersion: number, actorId: string, input?: MediaUse[]) {
    const checked = momentTextSchema.parse(text), images = mediaUsesSchema.parse(input ?? readMomentMedia(context, id, "draft"));
    db.transaction(() => {
      owner(actorId); const row = read(id); version(row, expectedVersion);
      if (row.text === checked && JSON.stringify(images) === JSON.stringify(readMomentMedia(context, id, "draft"))) return;
      setMomentMedia(context, id, "draft", images);
      db.update(moments).set({ text: checked, updatedAt: new Date(), version: row.version + 1 }).where(eq(moments.id, id)).run();
      log(actorId, "moment.save", id);
    }, { behavior: "immediate" });
    return output(read(id));
  }
  function publish(id: string, expectedVersion: number, actorId: string) {
    db.transaction(() => {
      owner(actorId); const row = read(id);
      const images = readMomentMedia(context, id, "draft");
      const same = JSON.stringify(images) === JSON.stringify(readMomentMedia(context, id, "public")) && row.publicText === row.text && row.publishedAt;
      if (row.version === expectedVersion + 1 && same) return;
      version(row, expectedVersion);
      if (!row.text.trim() && !images.length) throw new AppError(400, "EMPTY_MOMENT", "发布前请填写小记文字或选择图片。");
      assertMediaReady(context, images.map(item => item.mediaId));
      if (same) return;
      setMomentMedia(context, id, "public", images);
      const now = new Date();
      db.update(moments).set({ publicText: row.text, everPublished: true, publishedAt: row.publishedAt ?? now, version: row.version + 1, updatedAt: now }).where(eq(moments.id, id)).run();
      log(actorId, "moment.publish", id);
    }, { behavior: "immediate" });
    return output(read(id));
  }
  function unpublish(id: string, expectedVersion: number, actorId: string) {
    db.transaction(() => {
      owner(actorId); const row = read(id);
      if (row.publicText === null && row.version === expectedVersion + 1) return;
      version(row, expectedVersion);
      if (row.publicText === null) return;
      db.update(moments).set({ publicText: null, version: row.version + 1, updatedAt: new Date() }).where(eq(moments.id, id)).run();
      log(actorId, "moment.unpublish", id);
    }, { behavior: "immediate" });
    return output(read(id));
  }
  function listAdmin(status = "all") {
    const rows = db.select().from(moments).orderBy(desc(moments.updatedAt), desc(moments.id)).all().map(output);
    return rows.filter(row => status === "all" || row.status === status);
  }
  function listPublic(cursor = "", requestedLimit = 6): MomentPage {
    const limit = Math.min(20, Math.max(1, Math.trunc(requestedLimit)));
    const after = cursor ? parseMomentCursor(cursor) : null;
    const condition = after ? or(lt(moments.publishedAt, after.time), and(eq(moments.publishedAt, after.time), lt(moments.id, after.id))) : undefined;
    const found = db.select({ id: moments.id, text: moments.publicText, publishedAt: moments.publishedAt }).from(moments)
      .where(and(isNotNull(moments.publicText), isNotNull(moments.publishedAt), condition))
      .orderBy(desc(moments.publishedAt), desc(moments.id)).limit(limit + 1).all();
    const hasMore = found.length > limit;
    const items = found.slice(0, limit).map(row => publicOutput(row));
    const last = items.at(-1);
    return { items, hasMore, nextCursor: hasMore && last ? Buffer.from(JSON.stringify([new Date(last.publishedAt).getTime(), last.id])).toString("base64url") : null };
  }
  function publicOutput(row: { id: string; text: string | null; publishedAt: Date | null }): PublicMoment {
    if (row.text === null || row.publishedAt === null) throw missing("小记不存在或未公开。");
    const uses = readMomentMedia(context, row.id, "public"), records = imageRecordMap(context, uses.map(item => item.mediaId));
    return { id: row.id, text: row.text, publishedAt: row.publishedAt.toISOString(), images: uses.map(item => {
      const record = records.get(item.mediaId);
      const dimensions = record ?? db.select({ width: media.width, height: media.height }).from(media).where(eq(media.id, item.mediaId)).get();
      if (!dimensions) throw new AppError(500, "MISSING_PUBLIC_MEDIA", "公开媒体记录异常。");
      return { ...item, width: dimensions.width, height: dimensions.height, widths: record?.variants.filter(size => size.key !== "thumb").map(size => size.width) ?? [] };
    }) };
  }
  function getPublic(id: string) { z.uuid().parse(id); const row = read(id); return publicOutput({ id: row.id, text: row.publicText, publishedAt: row.publishedAt }); }
  return { create, save, publish, unpublish, listAdmin, listPublic, getPublic, get: (id: string) => output(read(id)) };
}
