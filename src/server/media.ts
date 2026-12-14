import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { mkdir, open, readFile } from "node:fs/promises";
import path from "node:path";
import sharp, { type WebpOptions } from "sharp";
import { and, asc, desc, eq, inArray, ne, not, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { MAX_UPLOAD_BYTES, DEFAULT_MEDIA_QUOTA_BYTES, mediaDescriptionSchema, mediaIdSchema, type MediaInfo, type MediaView, type MediaVariant, type MediaReference } from "@/lib/media";
import { getDatabase, type DatabaseContext } from "./db";
import { adminOwner, articles, articleRevisions, auditLog, media, mediaRepairs, momentMedia, moments, revisionMedia, settingsMedia } from "./db/schema";
import { AppError, conflict, missing } from "./errors";
import { recordUndo } from "./undo";

export const mediaInTrash = inArray(media.state, ["recycled", "purging"]);
const recycleBatch = z.strictObject({
  items: z.array(z.strictObject({ id: mediaIdSchema, expectedVersion: z.number().int().positive() })).min(1).max(24)
    .refine(items => new Set(items.map(item => item.id)).size === items.length)
});
export function uploadsRoot(context: Pick<DatabaseContext, "filename">) { return path.join(path.dirname(context.filename), "uploads"); }
// Keep the gate shared across Next.js route bundles and hot reloads. This is not a queue:
// backups reject unfinished uploads, and new uploads fail visibly while files are copied.
const globalStorage = globalThis as typeof globalThis & {
  limpidStorageOperations?: { uploads: Map<string, string>; snapshots: Set<string> };
};
const storageOperations = globalStorage.limpidStorageOperations ??= { uploads: new Map(), snapshots: new Set() };
const activeUploads = storageOperations.uploads;
export async function withMediaSnapshot<T>(context: DatabaseContext, action: () => Promise<T>): Promise<T> {
  if (storageOperations.snapshots.has(context.filename) || [...activeUploads.values()].includes(context.filename)) {
    throw new AppError(503, "STORAGE_BUSY", "媒体正在上传、备份或清理，请等待当前操作完成后重试。");
  }
  storageOperations.snapshots.add(context.filename);
  try { return await action(); } finally { storageOperations.snapshots.delete(context.filename); }
}
const hash = (value: Buffer) => createHash("sha256").update(value).digest("hex");
function formatOf(bytes: Buffer) {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return { mime: "image/png", format: "png", extension: "png" };
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return { mime: "image/jpeg", format: "jpeg", extension: "jpg" };
  if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return { mime: "image/webp", format: "webp", extension: "webp" };
  throw new AppError(400, "UNSUPPORTED_IMAGE", "只接受真实 JPEG、PNG、WebP 图片，不支持 SVG、GIF 或其他文件。");
}
export function safeMediaPath(context: DatabaseContext, relative: string) {
  const root = uploadsRoot(context);
  if (!/^[a-f0-9-]{36}\/(?:g-[a-f0-9-]{36}\/)?(original\.(jpg|png|webp)|thumb\.webp|w\d+\.webp)$/.test(relative)) throw new AppError(500, "INVALID_MEDIA_PATH", "图片存储路径异常。");
  for (let parent = path.resolve(root, relative); ; parent = path.dirname(parent)) {
    if (existsSync(parent) && lstatSync(parent).isSymbolicLink()) throw new AppError(500, "INVALID_MEDIA_PATH", "图片路径不能包含符号链接。");
    if (parent === path.resolve(root) || path.dirname(parent) === parent) break;
  }
  const filename = path.resolve(root, relative);
  if (existsSync(filename)) {
    const resolvedRoot = realpathSync(root), resolved = realpathSync(filename);
    const difference = path.relative(resolvedRoot, resolved);
    if (difference.startsWith("..") || path.isAbsolute(difference) || !lstatSync(filename).isFile()) throw new AppError(500, "INVALID_MEDIA_PATH", "图片存储路径异常。");
  }
  return filename;
}
function variantsOf(row: typeof media.$inferSelect): MediaVariant[] {
  return z.array(z.object({ key: z.string().regex(/^(thumb|w\d+)$/), width: z.number().int().positive(), height: z.number().int().positive(), bytes: z.number().int().positive(), mime: z.literal("image/webp"), path: z.string() })).parse(JSON.parse(row.variants));
}
function owner(context: DatabaseContext, actor: string) {
  if (!context.db.select().from(adminOwner).where(eq(adminOwner.userId, actor)).get()) throw new AppError(403, "FORBIDDEN", "没有媒体管理权限。");
}
function record(context: DatabaseContext, id: string) {
  mediaIdSchema.parse(id);
  const found = context.db.select().from(media).where(eq(media.id, id)).get();
  if (!found || found.state === "purging") throw missing("图片不存在。");
  return found;
}
export function assertMediaReady(context: DatabaseContext, ids: string[], checkFiles = true) {
  for (const id of [...new Set(ids)]) {
    const row = record(context, id);
    if (row.state !== "ready") throw conflict("图片尚未就绪或已回收，请重新选择图片后再保存/发布。");
    if (checkFiles) {
      for (const file of [{ path: row.originalPath, bytes: row.bytes }, ...variantsOf(row)]) {
        const target = safeMediaPath(context, file.path);
        if (!existsSync(target) || lstatSync(target).size !== file.bytes) throw conflict("图片文件缺失或不完整，发布尚未成功，请修复媒体文件。");
        if (file.path === row.originalPath && hash(readFileSync(target)) !== row.hash) throw conflict("原图字节校验失败，发布尚未成功；请先修复媒体。");
      }
    }
  }
}
export function setRevisionMedia(context: DatabaseContext, revisionId: string, ids: string[]) {
  assertMediaReady(context, ids);
  if (ids.length) context.db.insert(revisionMedia).values([...new Set(ids)].map(mediaId => ({ revisionId, mediaId }))).onConflictDoNothing().run();
}
export function setSettingsMedia(context: DatabaseContext, ids: string[]) {
  assertMediaReady(context, ids);
  context.db.delete(settingsMedia).run();
  if (ids.length) context.db.insert(settingsMedia).values([...new Set(ids)].map(mediaId => ({ mediaId }))).run();
}
// Draft-only references prevent recycling without granting public access via settings_media.
const aboutDraftMedia = sql`SELECT ref.value FROM site_settings s, json_each(s.value, '$.aboutEditor.draft.mediaIds') ref`;
export function mediaReferences(context: DatabaseContext, id: string): MediaReference[] {
  const revisionRefs = context.db.select({ id: articles.id, title: articleRevisions.title, revision: articleRevisions.number, revisionId: articleRevisions.id, draftId: articles.draftRevisionId, publishedId: articles.publishedRevisionId, deletedAt: articles.deletedAt }).from(revisionMedia)
    .innerJoin(articleRevisions, eq(revisionMedia.revisionId, articleRevisions.id)).innerJoin(articles, eq(articles.id, articleRevisions.articleId)).where(eq(revisionMedia.mediaId, id)).all();
  const momentRefs = context.db.select({ id: moments.id, visibility: moments.visibility, deletedAt: moments.deletedAt, text: moments.text }).from(momentMedia).innerJoin(moments, eq(moments.id, momentMedia.momentId)).where(eq(momentMedia.mediaId, id)).all();
  return [
    // Recycled articles keep their revisions, so their images stay referenced until the article is restored.
    ...revisionRefs.map(row => ({ kind: "article" as const, id: row.id, title: row.title || "未命名草稿", revision: row.revision, scope: row.deletedAt ? "回收站中的文章" : row.revisionId === row.publishedId ? "公开版" : row.revisionId === row.draftId ? "草稿" : "历史版本" })),
    // A moment in the recycle bin keeps its images, like an article, until it is restored.
    ...momentRefs.map(row => ({ kind: "moment" as const, id: row.id, title: row.text.slice(0, 40) || "图片小记", scope: row.deletedAt ? "回收站中的小记" : row.visibility === "public" ? "公开版" : "仅自己可见" })),
    ...(context.db.select().from(settingsMedia).where(eq(settingsMedia.mediaId, id)).get() ? [{ kind: "about" as const, id: "site", title: "关于页", scope: "公开版" }] : []),
    ...(context.db.get(sql`SELECT 1 WHERE ${id} IN (${aboutDraftMedia})`) ? [{ kind: "about" as const, id: "site", title: "关于页", scope: "草稿" }] : [])
  ];
}
export function isMediaPublic(context: DatabaseContext, id: string) {
  return mediaReferences(context, id).some(item => item.scope === "公开版");
}
function mediaInfo(context: DatabaseContext, row: typeof media.$inferSelect): MediaInfo {
  const refs = mediaReferences(context, row.id);
  return { id: row.id, originalName: row.originalName, mime: row.mime, bytes: row.bytes, storedBytes: row.storedBytes, width: row.width, height: row.height, state: row.state, version: row.version, alt: row.alt, caption: row.caption, source: row.source, createdAt: row.createdAt.toISOString(), references: refs.length, publishedReferences: refs.filter(item => item.scope === "公开版").length };
}
export function imageRecordMap(context: DatabaseContext, ids: string[]) {
  const rows = ids.length ? context.db.select().from(media).where(inArray(media.id, ids)).all() : [];
  return new Map(rows.filter(row => row.state === "ready").map(row => [row.id, { width: row.width, height: row.height, variants: variantsOf(row) }]));
}

const SHARP_INPUT = { limitInputPixels: 40_000_000, failOn: "warning" } as const;
async function imageMetadata(bytes: Buffer) {
  const metadata = await sharp(bytes, SHARP_INPUT).metadata();
  if (metadata.format !== formatOf(bytes).format || !metadata.width || !metadata.height || (metadata.pages ?? 1) > 1 || metadata.width > 16000 || metadata.height > 16000) throw new AppError(400, "INVALID_IMAGE", "图片尺寸或内容不受支持，不接受动画图片。");
  return metadata;
}

// Lossless WebP may cost up to this many times the bytes of the high-quality lossy encoding and still be
// chosen. Screenshots and diagrams stay well under it (lossless is often the smaller of the two, and
// lossy blurs coloured text); photographs run three to five times and go lossy.
const LOSSLESS_ALLOWANCE = 2.5;
/** A pasted image is stored as WebP, keeping as much of the pasted picture as is sensible:
 *  - PNG (screenshots, copied pictures) becomes lossless WebP, the same pixels in roughly two thirds
 *    of the bytes, unless it is photographic; then WebP at quality 92, which looks the same.
 *  - JPEG becomes the highest-quality WebP that is no larger than the JPEG, so nothing grows.
 *  - WebP stays as it is.
 *  Orientation is applied to the pixels and the colour profile is kept. Encoding is deterministic, so a
 *  retried upload produces the same bytes and is recognised. */
async function pastedAsWebp(bytes: Buffer) {
  const { format } = formatOf(bytes);
  if (format === "webp") return bytes;
  await imageMetadata(bytes);
  const encode = (options: WebpOptions) => sharp(bytes, SHARP_INPUT).rotate().keepIccProfile().webp(options).timeout({ seconds: 60 }).toBuffer();
  if (format === "png") {
    const lossy = await encode({ quality: 92, smartSubsample: true });
    // Lossless WebP comes to roughly half to two thirds of the PNG. When even half would be over the
    // allowance, the picture is photographic and the slow lossless pass is skipped.
    if (bytes.length / 2 > lossy.length * LOSSLESS_ALLOWANCE) return lossy;
    const lossless = await encode({ lossless: true });
    return lossless.length <= lossy.length * LOSSLESS_ALLOWANCE ? lossless : lossy;
  }
  for (const quality of [92, 86, 80]) {
    const output = await encode({ quality, smartSubsample: true });
    if (output.length <= bytes.length) return output;
  }
  return encode({ quality: 75, smartSubsample: true });
}

async function derivedImages(bytes: Buffer, id: string, directory = id) {
  const metadata = await imageMetadata(bytes);
  const rotated = (metadata.orientation ?? 1) >= 5;
  const width = rotated ? metadata.height : metadata.width, height = rotated ? metadata.width : metadata.height;
  const outputs: { variant: MediaVariant; data: Buffer }[] = [];
  for (const size of [...new Set([480, 960, 1600].map(size => Math.min(size, width)))]) {
    const { data, info } = await sharp(bytes, { limitInputPixels: 40_000_000, failOn: "warning" }).rotate().resize({ width: size, withoutEnlargement: true }).webp({ quality: 85 }).timeout({ seconds: 10 }).toBuffer({ resolveWithObject: true });
    outputs.push({ variant: { key: `w${info.width}`, width: info.width, height: info.height, bytes: data.length, mime: "image/webp", path: `${directory}/w${info.width}.webp` }, data });
  }
  const thumb = await sharp(bytes, { limitInputPixels: 40_000_000, failOn: "warning" }).rotate().resize(320, 320, { fit: "cover" }).webp({ quality: 80 }).timeout({ seconds: 10 }).toBuffer();
  outputs.push({ variant: { key: "thumb", width: 320, height: 320, bytes: thumb.length, mime: "image/webp", path: `${directory}/thumb.webp` }, data: thumb });
  return { width, height, outputs };
}

export function mediaService(context = getDatabase(), quota = Number(process.env.MEDIA_QUOTA_BYTES ?? DEFAULT_MEDIA_QUOTA_BYTES)) {
  const db = context.db;
  const quotaBytes = z.number().int().positive().max(100 * 1024 ** 3).parse(quota);
  function used() { return db.select({ bytes: sql<number>`coalesce(sum(${media.storedBytes}), 0)` }).from(media).get()?.bytes ?? 0; }
  function log(actor: string, action: string, id: string) { db.insert(auditLog).values({ id: randomUUID(), actorId: actor, action, resourceId: id, createdAt: new Date() }).run(); }
  /** `source: "paste"` stores the image as WebP (see pastedAsWebp); files keep their own format. */
  async function upload(input: { id: string; name: string; type: string; bytes: Buffer; source?: "paste" | "file" }, actor: string) {
    const id = mediaIdSchema.parse(input.id); owner(context, actor);
    if (storageOperations.snapshots.has(context.filename)) throw new AppError(503, "STORAGE_BUSY", "媒体正在备份，图片尚未上传，请稍后重试。");
    if (!input.name || input.name.length > 200 || /[\/\\\x00-\x1f\x7f]/.test(input.name) || input.name === "." || input.name === "..") throw new AppError(400, "INVALID_FILENAME", "文件名无效，不允许路径或控制字符。");
    if (!input.bytes.length || input.bytes.length > MAX_UPLOAD_BYTES) throw new AppError(413, "IMAGE_TOO_LARGE", "单张图片最多10MiB，不能上传空文件。");
    const actual = formatOf(input.bytes);
    if (actual.format === "png") {
      // Inspect PNG chunks instead of trusting file extensions or allowing hidden APNG frames.
      for (let offset = 8; offset + 12 <= input.bytes.length;) {
        const length = input.bytes.readUInt32BE(offset);
        if (length > input.bytes.length - offset - 12) break;
        if (input.bytes.toString("ascii", offset + 4, offset + 8) === "acTL") throw new AppError(400, "ANIMATED_IMAGE", "本阶段不支持动画图片。");
        offset += length + 12;
      }
    }
    if (input.type !== actual.mime && input.type !== "application/octet-stream") throw new AppError(400, "IMAGE_TYPE_MISMATCH", "文件实际格式与声明不一致。");
    // From here on a pasted image is its WebP: the hash, name, sizes and stored original all describe it.
    let bytes = input.bytes, name = input.name, stored = actual;
    if (input.source === "paste" && actual.format !== "webp") {
      try { bytes = await pastedAsWebp(input.bytes); }
      catch (error) { if (error instanceof AppError) throw error; throw new AppError(400, "IMAGE_UPLOAD_FAILED", "无法解码图片，请检查图片是否完整以及尺寸是否过大。"); }
      stored = formatOf(bytes); name = `${name.replace(/\.[a-z0-9]+$/i, "").slice(0, 195)}.webp`;
    }
    const digest = hash(bytes);
    const before = db.select().from(media).where(eq(media.id, id)).get();
    if (before) {
      if (before.hash !== digest || before.createdBy !== actor) throw conflict("上传ID已被另一张图片使用。");
      if (before.state === "ready") { assertMediaReady(context, [id]); return mediaInfo(context, before); }
      throw conflict("此上传尚未完成或失败，请从媒体库检查状态，再重新上传。");
    }
    // A public URL may remain in a browser cache. Never reuse it after a purge.
    if (db.select({ id: auditLog.id }).from(auditLog).where(and(eq(auditLog.resourceId, id), eq(auditLog.action, "media.purge"))).get()) throw conflict("该上传 ID 已彻底删除，请重新选择图片上传。");
    if (activeUploads.size >= 2) throw new AppError(429, "IMAGE_PROCESSING_BUSY", "同时最多处理两张图片，请稍后上传。");
    activeUploads.set(id, context.filename);
    let reserved = false;
    try {
      const { width, height, outputs } = await derivedImages(bytes, id);
      const total = bytes.length + outputs.reduce((sum, file) => sum + file.data.length, 0);
      db.transaction(tx => {
        if (used() + total > quotaBytes) throw new AppError(413, "MEDIA_QUOTA_EXCEEDED", "媒体总额度已满（包含原图、派生图和回收站），未保存此图片。");
        tx.insert(media).values({ id, originalName: name, originalPath: `${id}/original.${stored.extension}`, mime: stored.mime, bytes: bytes.length, storedBytes: total, width, height, hash: digest, variants: JSON.stringify(outputs.map(file => file.variant)), state: "processing", createdBy: actor, createdAt: new Date() }).run();
      }, { behavior: "immediate" });
      reserved = true;
      const root = uploadsRoot(context);
      await mkdir(root, { recursive: true });
      if (lstatSync(root).isSymbolicLink()) throw new Error("storage");
      await mkdir(path.join(root, id));
      const files = [{ path: `${id}/original.${stored.extension}`, data: bytes }, ...outputs.map(file => ({ path: file.variant.path, data: file.data }))];
      for (const file of files) {
        const handle = await open(safeMediaPath(context, file.path), "wx", 0o600);
        try { await handle.writeFile(file.data); await handle.sync(); } finally { await handle.close(); }
      }
      db.transaction(tx => { tx.update(media).set({ state: "ready" }).where(eq(media.id, id)).run(); log(actor, "media.upload", id); }, { behavior: "immediate" });
      return mediaInfo(context, record(context, id));
    } catch (error) {
      if (reserved) db.update(media).set({ state: "failed" }).where(eq(media.id, id)).run();
      if (error instanceof AppError) throw error;
      throw new AppError(reserved ? 503 : 400, "IMAGE_UPLOAD_FAILED", reserved ? "文件写入失败，图片未就绪。请检查媒体库中的失败记录，原文件不自动删除。" : "无法解码图片，请检查图片是否完整以及尺寸是否过大。");
    } finally { activeUploads.delete(id); }
  }
  /** `view` picks the library ("all"), the images nothing refers to yet ("unused"), or the recycle bin.
   *  `counts` gives the size of each view for the filter labels, regardless of the keyword. */
  function list(page = 1, view: MediaView | boolean = "all", keyword = "") {
    const chosen: MediaView = view === true ? "recycled" : view === false ? "all" : view;
    const size = 24;
    const term = `%${keyword.trim().slice(0, 100).replace(/[\\%_]/g, "\\$&")}%`;
    // Unused: no article revision, moment or the about page refers to it — the same rule recycling checks.
    const unreferenced = sql`NOT EXISTS (SELECT 1 FROM revision_media WHERE media_id = ${media.id}) AND NOT EXISTS (SELECT 1 FROM moment_media WHERE media_id = ${media.id}) AND NOT EXISTS (SELECT 1 FROM settings_media WHERE media_id = ${media.id}) AND ${media.id} NOT IN (${aboutDraftMedia})`;
    const scopes = { all: not(mediaInTrash), unused: and(not(mediaInTrash), unreferenced), recycled: mediaInTrash };
    const filter = and(scopes[chosen], sql`${media.originalName} LIKE ${term} ESCAPE '\\'`);
    const total = db.select({ count: sql<number>`count(*)` }).from(media).where(filter).get()?.count ?? 0;
    const pages = Math.max(1, Math.ceil(total / size)); const current = Math.min(pages, Math.max(1, page));
    const count = (where: SQL | undefined) => db.select({ count: sql<number>`count(*)` }).from(media).where(where).get()?.count ?? 0;
    const counts = { all: count(scopes.all), unused: count(scopes.unused), recycled: count(scopes.recycled) };
    return { items: db.select().from(media).where(filter).orderBy(desc(media.createdAt), asc(media.id)).limit(size).offset((current - 1) * size).all().map(row => mediaInfo(context, row)), total, page: current, pages, usedBytes: used(), quotaBytes, counts };
  }
  function update(id: string, expectedVersion: number, input: unknown, actor: string) {
    const values = mediaDescriptionSchema.strict().parse(input);
    db.transaction(tx => { owner(context, actor); const before = record(context, id); if (before.version !== expectedVersion) throw conflict("媒体信息已变化，请重新加载。"); if (before.state !== "ready") throw conflict("仅能编辑已就绪图片。"); tx.update(media).set({ ...values, version: before.version + 1 }).where(eq(media.id, id)).run(); log(actor, "media.update", id); }, { behavior: "immediate" });
    return { item: mediaInfo(context, record(context, id)), references: mediaReferences(context, id) };
  }
  function recycleMany(input: unknown, actor: string) {
    const { items } = recycleBatch.parse(input);
    return db.transaction(tx => {
      owner(context, actor);
      const states: Record<string, string> = {}, versions: Record<string, number> = {};
      for (const { id, expectedVersion } of items) {
        const before = record(context, id);
        if (before.version !== expectedVersion || before.state === "recycled") throw conflict("媒体信息已变化，请重新选择。");
        if (activeUploads.has(id)) throw conflict("图片仍在上传或修复，暂不能回收。");
        if (mediaReferences(context, id).length) throw conflict(`图片“${before.originalName}”仍被文章、历史版本、小记或关于页引用，不能回收。`);
        states[id] = before.state;
        versions[id] = before.version + 1;
        tx.update(media).set({ state: "recycled", version: versions[id] }).where(eq(media.id, id)).run();
        log(actor, "media.recycle", id);
      }
      const first = items[0].id;
      const undo = items.length === 1
        ? recordUndo(context, { actorId: actor, kind: "media.recycle", resourceId: first, before: { fields: { state: states[first] } }, after: { fields: { state: "recycled" }, extra: { version: versions[first] } } })
        : recordUndo(context, { actorId: actor, kind: "media.recycle-many", resourceId: randomUUID(), before: { fields: { states } }, after: { fields: { states: Object.fromEntries(items.map(item => [item.id, "recycled"])) }, extra: { versions } } });
      return { count: items.length, undo };
    }, { behavior: "immediate" });
  }
  function recycle(id: string, expectedVersion: number, actor: string) {
    const { undo } = recycleMany({ items: [{ id, expectedVersion }] }, actor);
    return { recycled: true, undo };
  }
  function restore(id: string, expectedVersion: number, actor: string) {
    db.transaction(tx => {
      owner(context, actor); const before = record(context, id);
      if (before.version !== expectedVersion || before.state !== "recycled") throw conflict("图片状态已变化。");
      tx.update(media).set({ state: "ready", version: before.version + 1 }).where(eq(media.id, id)).run();
      assertMediaReady(context, [id]); log(actor, "media.restore", id);
    }, { behavior: "immediate" });
    return mediaInfo(context, record(context, id));
  }
  async function file(id: string, variant = "original", actor?: string) {
    const row = record(context, id);
    // Only the owner may preview the square thumbnail while an image is in the trash.
    if (row.state !== "ready") {
      if (row.state !== "recycled" || variant !== "thumb" || !actor) throw missing("图片不存在或未就绪。");
      owner(context, actor);
    }
    const info = variant === "original" ? { path: row.originalPath, bytes: row.bytes, mime: row.mime } : variantsOf(row).find(file => file.key === variant);
    if (!info) throw missing("图片尺寸不存在。");
    const target = safeMediaPath(context, info.path);
    if (!existsSync(target) || lstatSync(target).size !== info.bytes) throw missing("图片文件缺失。");
    return { data: await readFile(target), mime: info.mime, bytes: info.bytes };
  }
  async function inspect(id: string, actor: string) {
    owner(context, actor); const row = record(context, id);
    const issues: string[] = [];
    for (const image of [{ path: row.originalPath, bytes: row.bytes, original: true }, ...variantsOf(row).map(item => ({ ...item, original: false }))]) {
      try {
        const filename = safeMediaPath(context, image.path);
        if (!existsSync(filename) || lstatSync(filename).size !== image.bytes) { issues.push(`${image.original ? "原图" : image.path.split("/").at(-1)}缺失或大小不匹配`); continue; }
        const data = await readFile(filename);
        if (image.original && hash(data) !== row.hash) { issues.push("原图字节校验不通过"); continue; }
        await sharp(data, { limitInputPixels: 40_000_000, failOn: "warning" }).resize(8, 8, { fit: "inside" }).timeout({ seconds: 10 }).raw().toBuffer();
      } catch { issues.push(`${image.original ? "原图" : "派生图"}无法完整解码`); }
    }
    const repairs = db.select({ id: mediaRepairs.id, state: mediaRepairs.state, errorCode: mediaRepairs.errorCode, reservedBytes: mediaRepairs.reservedBytes, createdAt: mediaRepairs.createdAt }).from(mediaRepairs).where(eq(mediaRepairs.mediaId, id)).orderBy(desc(mediaRepairs.createdAt)).limit(20).all().map(item => ({ ...item, createdAt: item.createdAt.toISOString() }));
    return { item: mediaInfo(context, row), issues, repairs, ok: issues.length === 0 && row.state === "ready", originalHash: row.hash };
  }
  function quarantine(id: string, expectedVersion: number, actor: string) {
    owner(context, actor);
    if (storageOperations.snapshots.has(context.filename) || activeUploads.has(id)) throw conflict("媒体正在处理，不能隔离。");
    return db.transaction(() => {
      const row = record(context, id); if (row.version !== expectedVersion) throw conflict("媒体信息已变化，请重新加载。");
      db.update(media).set({ state: "failed", version: row.version + 1 }).where(eq(media.id, id)).run(); log(actor, "media.quarantine", id);
      return mediaInfo(context, record(context, id));
    }, { behavior: "immediate" });
  }
  async function repair(id: string, expectedVersion: number, actor: string, recoveredOriginal?: Buffer) {
    owner(context, actor);
    const before = record(context, id); if (before.version !== expectedVersion) throw conflict("媒体信息已变化，请重新加载。");
    if (storageOperations.snapshots.has(context.filename) || activeUploads.has(id)) throw new AppError(503, "STORAGE_BUSY", "媒体正在处理或备份，请稍后再试。");
    if (activeUploads.size >= 2) throw new AppError(429, "IMAGE_PROCESSING_BUSY", "同时最多处理两张图片。");
    activeUploads.set(id, context.filename);
    const repairId = randomUUID(), folder = `${id}/g-${repairId}`;
    let reserved = false;
    try {
      const bytes = recoveredOriginal ?? (existsSync(safeMediaPath(context, before.originalPath)) ? await readFile(safeMediaPath(context, before.originalPath)) : null);
      if (!bytes || bytes.length !== before.bytes || bytes.length > MAX_UPLOAD_BYTES || hash(bytes) !== before.hash) throw conflict("原图缺失或损坏；请提供与原图 SHA-256 完全相同的备份字节。不能用另一张图覆盖历史内容。");
      if (formatOf(bytes).mime !== before.mime) throw conflict("恢复原图格式与记录不一致。");
      const { width, height, outputs } = await derivedImages(bytes, id, folder);
      if (width !== before.width || height !== before.height) throw conflict("原图尺寸与历史记录不一致。");
      const additionalBytes = outputs.reduce((sum, item) => sum + item.data.length, 0) + (recoveredOriginal ? bytes.length : 0);
      db.transaction(() => {
        const current = record(context, id); if (current.version !== expectedVersion) throw conflict("媒体信息已变化。");
        if (used() + additionalBytes > quotaBytes) throw new AppError(413, "MEDIA_QUOTA_EXCEEDED", "修复需保留旧文件，当前额度不足；没有删除或替换旧文件。");
        // Reservation survives a crash and is conservative. Partial generations also count
        // against quota; nothing is automatically removed to claim reclaimed space.
        db.insert(mediaRepairs).values({ id: repairId, mediaId: id, state: "processing", variants: JSON.stringify(outputs.map(item => item.variant)), reservedBytes: additionalBytes, actorId: actor, createdAt: new Date(), updatedAt: new Date() }).run();
        db.update(media).set({ storedBytes: current.storedBytes + additionalBytes }).where(eq(media.id, id)).run();
      }, { behavior: "immediate" }); reserved = true;
      await mkdir(path.join(uploadsRoot(context), id), { recursive: true });
      const firstPath = safeMediaPath(context, `${folder}/thumb.webp`);
      await mkdir(path.dirname(firstPath));
      const originalPath = recoveredOriginal ? `${folder}/original.${formatOf(bytes).extension}` : before.originalPath;
      for (const item of [...(recoveredOriginal ? [{ path: originalPath, data: bytes }] : []), ...outputs.map(item => ({ path: item.variant.path, data: item.data }))]) {
        const handle = await open(safeMediaPath(context, item.path), "wx", 0o600);
        try { await handle.writeFile(item.data); await handle.sync(); } finally { await handle.close(); }
      }
      db.transaction(() => {
        const current = record(context, id); if (current.version !== expectedVersion) throw conflict("媒体在修复过程中变化，旧记录与新文件均保留。");
        db.update(media).set({ originalPath, variants: JSON.stringify(outputs.map(item => item.variant)), state: before.state === "recycled" ? "recycled" : "ready", version: current.version + 1 }).where(eq(media.id, id)).run();
        db.update(mediaRepairs).set({ state: "ready", updatedAt: new Date() }).where(eq(mediaRepairs.id, repairId)).run();
        db.update(mediaRepairs).set({ state: "failed", errorCode: "INTERRUPTED", updatedAt: new Date() }).where(and(eq(mediaRepairs.mediaId, id), ne(mediaRepairs.id, repairId), eq(mediaRepairs.state, "processing"))).run();
        log(actor, recoveredOriginal ? "media.recover-original" : before.state === "processing" || before.state === "failed" ? "media.resume" : "media.rebuild", id);
      }, { behavior: "immediate" });
      return mediaInfo(context, record(context, id));
    } catch (error) {
      if (reserved) db.update(mediaRepairs).set({ state: "failed", errorCode: error instanceof AppError ? error.code : "REPAIR_FAILED", updatedAt: new Date() }).where(eq(mediaRepairs.id, repairId)).run();
      if (error instanceof AppError) throw error;
      throw new AppError(503, "REPAIR_FAILED", "媒体修复失败，原图、旧派生文件和部分新文件均保留；没有报告成功或执行清理。");
    } finally { activeUploads.delete(id); }
  }
  return { upload, list, update, recycle, recycleMany, restore, file, repair, inspect, quarantine, get: (id: string) => ({ item: mediaInfo(context, record(context, id)), references: mediaReferences(context, id) }) };
}
